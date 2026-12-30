// ===== Cache policy =====
// Nến lịch sử đã đóng : cache dài (request không có since_time)
// Nến đang hình thành : cache ngắn (request có since_time, polling live)
// Tick mới nhất       : cache rất ngắn, endpoint riêng /ticks/latest
const PERIOD = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };
const HISTORY_TTL = { M1: 15, M5: 30, M15: 60, M30: 60, H1: 120, H4: 300, D1: 600 }; // giây
const HISTORY_GRACE = 30; // được phép trả bản cũ trong lúc làm mới ngầm
const LIVE_TTL = 2;
const LIVE_GRACE = 3;
const TICK_TTL = 2;
const TICK_GRACE = 3;

// Gộp các request MISS đồng thời cùng key thành 1 lần gọi origin (trong cùng isolate)
const inflight = new Map();

export default {
  async fetch(request, env, ctx) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-API-Key",
      "Access-Control-Expose-Headers": "X-Chart-Cache, X-Tick-Cache",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    };

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return withCors(json({ error: "Method not allowed" }, 405), cors);

    // Giới hạn theo IP để chặn bot đổi symbol/limit liên tục nhằm vượt cache.
    if (env.RATE_LIMITER) {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) return withCors(json({ error: "Too many requests" }, 429), cors);
    }

    const incoming = new URL(request.url);

    // ---------- Tick mới nhất ----------
    if (incoming.pathname === "/ticks/latest") {
      const symbol = String(incoming.searchParams.get("symbol") || "").trim().toUpperCase();
      if (!/^[A-Z0-9._#-]{3,32}$/.test(symbol)) return withCors(json({ error: "Invalid symbol" }, 400), cors);
      if (!env.RENDER_ORIGIN || !env.FOREX_API_KEY) return withCors(json({ error: "Edge origin is not configured" }, 503), cors);

      const keyUrl = new URL(request.url);
      keyUrl.pathname = "/__edge_cache/latest-tick";
      keyUrl.search = "?symbol=" + encodeURIComponent(symbol);

      const tickUrl = new URL("/api/mt5/ticks", env.RENDER_ORIGIN);
      tickUrl.searchParams.set("symbol", symbol);

      return edgeCached({
        ctx, cors,
        cacheKey: new Request(keyUrl.toString(), { method: "GET" }),
        ttl: TICK_TTL, grace: TICK_GRACE,
        cacheHeader: "X-Tick-Cache",
        label: true, // chèn edge_cache vào body JSON như bản cũ
        origin: () => fetch(tickUrl.toString(), {
          method: "GET",
          headers: { "X-API-Key": env.FOREX_API_KEY, "X-Client-Class": "public", "Accept": "application/json" }
        }),
        errName: "Tick origin"
      });
    }

    if (incoming.pathname !== "/chart/data") return withCors(json({ error: "Not found" }, 404), cors);

    // ---------- Chart data ----------
    const symbol = String(incoming.searchParams.get("symbol") || "").trim().toUpperCase();
    const timeframe = String(incoming.searchParams.get("timeframe") || "M15").trim().toUpperCase();
    const limit = Math.max(1, Math.min(1000, Number.parseInt(incoming.searchParams.get("limit") || "500", 10) || 500));
    const sinceRaw = incoming.searchParams.get("since_time");
    let sinceTime = sinceRaw && [...sinceRaw].every(ch => ch >= "0" && ch <= "9") ? Number(sinceRaw) : null;

    if (!/^[A-Z0-9._#-]{3,32}$/.test(symbol) || !PERIOD[timeframe]) {
      return withCors(json({ error: "Invalid symbol or timeframe" }, 400), cors);
    }
    if (sinceRaw && sinceTime === null) return withCors(json({ error: "Invalid since_time" }, 400), cors);
    if (!env.RENDER_ORIGIN || !env.FOREX_API_KEY) return withCors(json({ error: "Edge origin is not configured" }, 503), cors);

    // Snap since_time về đầu nến để mọi client polling dùng chung 1 cache key
    // (trước đây mỗi since_time khác nhau = 1 key riêng -> hit rate thấp).
    // Snap xuống chỉ trả thừa nến cũ, client merge theo time nên an toàn.
    if (sinceTime !== null) {
      const step = sinceTime > 1e11 ? PERIOD[timeframe] * 1000 : PERIOD[timeframe]; // hỗ trợ cả giây/ms
      sinceTime = Math.floor(sinceTime / step) * step;
    }

    const isLive = sinceTime !== null;
    const ttl = isLive ? LIVE_TTL : HISTORY_TTL[timeframe];
    const grace = isLive ? LIVE_GRACE : HISTORY_GRACE;

    const keyUrl = new URL(request.url);
    keyUrl.pathname = "/__edge_cache/chart-data";
    keyUrl.search = "";
    keyUrl.searchParams.set("symbol", symbol);
    keyUrl.searchParams.set("timeframe", timeframe);
    keyUrl.searchParams.set("limit", String(limit));
    if (isLive) keyUrl.searchParams.set("since_time", String(sinceTime));

    const upstream = new URL("/api/chart/data", env.RENDER_ORIGIN);
    upstream.searchParams.set("symbol", symbol);
    upstream.searchParams.set("timeframe", timeframe);
    upstream.searchParams.set("limit", String(limit));
    if (isLive) upstream.searchParams.set("since_time", String(sinceTime));

    return edgeCached({
      ctx, cors,
      cacheKey: new Request(keyUrl.toString(), { method: "GET" }),
      ttl, grace,
      cacheHeader: "X-Chart-Cache",
      label: false,
      origin: () => fetch(upstream.toString(), {
        method: "GET",
        headers: { "X-API-Key": env.FOREX_API_KEY, "X-Client-Class": "public", "Accept": "application/json" }
      }),
      errName: "Chart origin"
    });
  }
};

// ===== Edge cache với stale-while-revalidate + stale-if-error + request coalescing =====
async function edgeCached(o) {
  const cache = caches.default;
  const hit = await cache.match(o.cacheKey);
  let hitBody = null;
  let hitHeaders = null;
  let age = Infinity;

  if (hit) {
    age = (Date.now() - Number(hit.headers.get("X-Cached-At") || 0)) / 1000;
    hitHeaders = hit.headers;
    hitBody = await hit.arrayBuffer();
    if (age <= o.ttl) return build(hitBody, hitHeaders, "HIT", o.ttl - age, o);
    if (age <= o.ttl + o.grace) {
      // Trả bản cũ ngay, làm mới ở nền
      o.ctx.waitUntil(refresh(o).catch(() => {}));
      return build(hitBody, hitHeaders, "STALE", 0, o);
    }
  }

  let fresh;
  try {
    fresh = await refresh(o);
  } catch (_) {
    if (hitBody) return build(hitBody, hitHeaders, "STALE-ERROR", 0, o); // origin lỗi -> dùng bản cũ
    return withCors(json({ error: o.errName + " unavailable" }, 502), o.cors);
  }
  if (!fresh.ok) {
    if (hitBody) return build(hitBody, hitHeaders, "STALE-ERROR", 0, o);
    return withCors(json({ error: o.errName + " returned " + fresh.status }, fresh.status), o.cors);
  }
  return build(fresh.body, fresh.headers, "MISS", o.ttl, o);
}

function refresh(o) {
  const k = o.cacheKey.url;
  let p = inflight.get(k);
  if (p) return p;
  p = (async () => {
    const res = await o.origin();
    if (!res.ok) return { ok: false, status: res.status };
    const body = await res.arrayBuffer();
    const headers = new Headers(res.headers);
    headers.set("Content-Type", "application/json; charset=utf-8");
    headers.set("Cache-Control", "public, max-age=" + (o.ttl + o.grace)); // thời gian lưu thực tế ở edge
    headers.set("X-Cached-At", String(Date.now()));
    headers.delete("Set-Cookie");
    headers.delete("Content-Encoding"); // body đã được giải nén
    headers.delete("Content-Length");
    await caches.default.put(o.cacheKey, new Response(body.slice(0), { status: 200, headers }));
    return { ok: true, body, headers };
  })().finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

function build(body, headers, state, remaining, o) {
  const h = new Headers(headers);
  h.delete("X-Cached-At");
  h.delete("Content-Length");
  h.set("Cache-Control", "public, max-age=" + Math.max(0, Math.floor(remaining)));
  h.set(o.cacheHeader, state);
  let out = body;
  if (o.label) {
    try {
      const payload = JSON.parse(new TextDecoder().decode(body));
      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        payload.edge_cache = state;
        out = JSON.stringify(payload);
      }
    } catch (_) {}
  }
  return new Response(out, { status: 200, headers: mergeHeaders(h, o.cors) });
}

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
