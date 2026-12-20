# Forex chart edge cache (Cloudflare Workers Free)

This Worker is a read-only edge cache for `GET /api/chart/data`. It does not handle ticks, account data, settings, signals submission, or trading commands. On a cache miss it fetches the chart snapshot from Render using a server-side API key; concurrent viewers in the same Cloudflare cache location can reuse the cached response.

## Deploy

1. Create a Cloudflare Worker named `forex-chart-edge`.
2. From this directory, deploy with `npx wrangler deploy`, or paste `src/index.js` into the Worker editor.
3. Set the Worker variable `RENDER_ORIGIN` to `https://investforex.onrender.com`.
4. Add a Worker secret named `FOREX_API_KEY` with the same value as Render's `FOREX_API_KEY` using `npx wrangler secret put FOREX_API_KEY`. Never put this secret in `docs/config.js`.
5. Copy the Worker URL, for example `https://forex-chart-edge.<account>.workers.dev`.
6. Set `window.FOREX_CHART_EDGE_BASE` in `docs/config.js` to that URL and publish the GitHub Pages update. Leave it empty to use Render directly.

## Cache policy

- M15 and other intraday frames: 5 seconds.
- H1/H4: 15 seconds.
- D1: 30 seconds.
- Cache keys include symbol, timeframe, limit and since_time.
- Only successful read-only chart responses are cached.
- The browser IndexedDB cache remains enabled as a second cache layer.

## Free-plan notes

Cloudflare Workers Free currently has a daily request quota. Each browser request still counts as a Worker request, but cache hits do not call Render. Cache storage is edge-local and can be evicted; it is not a durable database. If the Worker quota is reached or the Worker is unavailable, the frontend automatically falls back to the authenticated Render API.

This Worker deliberately does not proxy any trading endpoint.
