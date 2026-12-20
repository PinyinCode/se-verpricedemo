export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "*";
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-API-Key",
      "Access-Control-Expose-Headers": "X-Chart-Cache, X-Tick-Cache",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "GET") {
      return withCors(json({ error: "Method not allowed" }, 405), cors);
    }

    const incoming = new URL(request.url);
    if (incoming.pathname === "/ticks/latest") {
      const symbol = String(incoming.searchParams.get("symbol") || "").trim().toUpperCase();
      if (!/^[A-Z0-9._#-]{3,32}$/.test(symbol)) return withCors(json({ error: "Invalid symbol" }, 400), cors);
      if (!env.RENDER_ORIGIN || !env.FOREX_API_KEY) return withCors(json({ error: "Edge origin is not configured" }, 503), cors);
      const tickCacheUrl = new URL(request.url);
      tickCacheUrl.pathname = "/__edge_cache/latest-tick";
      tickCacheUrl.search = "?symbol=" + encodeURIComponent(symbol);
      const cache = caches.default;
      const tickCacheKey = new Request(tickCacheUrl.toString(), { method: "GET" });
      const cachedTick = await cache.match(tickCacheKey);
      if (cachedTick) {
        const headers = new Headers(cachedTick.headers);
        headers.set("X-Tick-Cache", "HIT");
        const cachedBody = await cachedTick.text();
        let hitBody = cachedBody;
        try {
          const payload = JSON.parse(cachedBody);
          if (payload && typeof payload === "object" && !Array.isArray(payload)) {
            payload.edge_cache = "HIT";
            hitBody = JSON.stringify(payload);
          }
        } catch (_) {}
        return new Response(hitBody, { status: cachedTick.status, headers: mergeHeaders(headers, cors) });
      }
      const tickUrl = new URL("/api/mt5/ticks", env.RENDER_ORIGIN);
      tickUrl.searchParams.set("symbol", symbol);
      let tickResponse;
      try {
        tickResponse = await fetch(tickUrl.toString(), { method: "GET", headers: { "X-API-Key": env.FOREX_API_KEY, "Accept": "application/json" } });
      } catch (_) { return withCors(json({ error: "Tick origin unavailable" }, 502), cors); }
      if (!tickResponse.ok) return withCors(json({ error: "Tick origin returned " + tickResponse.status }, tickResponse.status), cors);
      const tickBody = await tickResponse.arrayBuffer();
      const tickHeaders = new Headers(tickResponse.headers);
      tickHeaders.set("Content-Type", "application/json; charset=utf-8");
      tickHeaders.set("Cache-Control", "public, max-age=5");
      tickHeaders.set("X-Tick-Cache", "MISS");
      tickHeaders.delete("Set-Cookie");
      await cache.put(tickCacheKey, new Response(tickBody.slice(0), { status: 200, headers: tickHeaders }));
      let missBody = tickBody;
      try {
        const payload = JSON.parse(new TextDecoder().decode(tickBody));
        if (payload && typeof payload === "object" && !Array.isArray(payload)) {
          payload.edge_cache = "MISS";
          missBody = JSON.stringify(payload);
        }
      } catch (_) {}
      return new Response(missBody, { status: 200, headers: mergeHeaders(tickHeaders, cors) });
    }
    if (incoming.pathname !== "/chart/data") {
      return withCors(json({ error: "Not found" }, 404), cors);
    }

    const symbol = String(incoming.searchParams.get("symbol") || "").trim().toUpperCase();
    const timeframe = String(incoming.searchParams.get("timeframe") || "M15").trim().toUpperCase();
    const allowedTimeframes = new Set(["M1", "M5", "M15", "M30", "H1", "H4", "D1"]);
    const limit = Math.max(1, Math.min(1000, Number.parseInt(incoming.searchParams.get("limit") || "500", 10) || 500));
    const sinceRaw = incoming.searchParams.get("since_time");
    const sinceTime = sinceRaw && [...sinceRaw].every(ch => ch >= "0" && ch <= "9") ? Number(sinceRaw) : null;

    if (!/^[A-Z0-9._#-]{3,32}$/.test(symbol) || !allowedTimeframes.has(timeframe)) {
      return withCors(json({ error: "Invalid symbol or timeframe" }, 400), cors);
    }
    if (sinceRaw && sinceTime === null) {
      return withCors(json({ error: "Invalid since_time" }, 400), cors);
    }
    if (!env.RENDER_ORIGIN || !env.FOREX_API_KEY) {
      return withCors(json({ error: "Edge origin is not configured" }, 503), cors);
    }

    const ttl = timeframe === "D1" ? 30 : timeframe === "H1" || timeframe === "H4" ? 15 : 5;
    const cacheUrl = new URL(request.url);
    cacheUrl.pathname = "/__edge_cache/chart-data";
    cacheUrl.search = "";
    cacheUrl.searchParams.set("symbol", symbol);
    cacheUrl.searchParams.set("timeframe", timeframe);
    cacheUrl.searchParams.set("limit", String(limit));
    if (sinceTime !== null) cacheUrl.searchParams.set("since_time", String(sinceTime));

    const cache = caches.default;
    const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
    const hit = await cache.match(cacheKey);
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set("X-Chart-Cache", "HIT");
      return new Response(hit.body, { status: hit.status, headers: mergeHeaders(headers, cors) });
    }

    const upstream = new URL("/api/chart/data", env.RENDER_ORIGIN);
    upstream.searchParams.set("symbol", symbol);
    upstream.searchParams.set("timeframe", timeframe);
    upstream.searchParams.set("limit", String(limit));
    if (sinceTime !== null) upstream.searchParams.set("since_time", String(sinceTime));

    let response;
    try {
      response = await fetch(upstream.toString(), {
        method: "GET",
        headers: { "X-API-Key": env.FOREX_API_KEY, "Accept": "application/json" }
      });
    } catch (_) {
      return withCors(json({ error: "Chart origin unavailable" }, 502), cors);
    }
    if (!response.ok) {
      return withCors(json({ error: "Chart origin returned " + response.status }, response.status), cors);
    }

    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "public, max-age=" + ttl);
    headers.set("X-Chart-Cache", "MISS");
    headers.delete("Set-Cookie");
    const body = await response.arrayBuffer();
    const cacheResponse = new Response(body.slice(0), { status: 200, headers });
    await cache.put(cacheKey, cacheResponse.clone());

    headers.set("X-Chart-Cache", "MISS");
    return new Response(body, { status: 200, headers: mergeHeaders(headers, cors) });
  }
};

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function mergeHeaders(headers, cors) {
  const result = new Headers(headers);
  for (const [key, value] of Object.entries(cors)) result.set(key, value);
  return result;
}

function withCors(response, cors) {
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: mergeHeaders(response.headers, cors)
  });
}
