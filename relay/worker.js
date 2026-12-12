// Nimbus Gap radar relay — a Cloudflare Worker.
//
// The page cannot read ims.gov.il itself (IMS sends no cross-origin header), so this Worker passes the radar on.
// It adds nothing and computes nothing: the forecast is worked out in each visitor's browser.
//
//   every 2 min (cron)         read the IMS radar listing, copy the frames not stored yet into KV
//   GET /latest.json           {updated, frames: [{id: "YYYYMMDDHHMM"}], colorbar: [["#rrggbb", mm/h], ...]}
//                              frames = the last ~2 h, oldest first; id = Israel local time, as IMS lists it
//   GET /frame/<id>.png        one frame: 940x940 PNG, transparent = no rain, colours = the colour bar's classes
//
// KV (binding FRAMES): "latest" = the JSON above; "frame:<id>" = the PNG, kept for KEEP seconds.
// Free-tier budget: about 290 new frames a day, each one frame write and one listing write, so about 580 KV writes
// (limit 1,000). IMS sees one listing request per run and each frame once, however many people use the page.
// Reads: a frame never changes, so it is answered from Cloudflare's cache when it is there, then from this
// isolate's memory, and only then from KV (limit 100,000 reads a day). A frame that is not in the current listing is
// refused without asking KV. Many visitors, or one visitor in a loop, cost a handful of KV reads per frame instead
// of one per request.
// Radar data: Israel Meteorological Service (ims.gov.il), passed on under its terms of use (ims.gov.il/he/termOfuse).

const IMS = "https://ims.gov.il";
const UA = { "User-Agent": "nimbus-gap-relay/1 (rain radar relay)" };
const KEEP = 3 * 3600;      // seconds a frame stays in KV (the listing covers ~2 h)
const STALE = 30 * 60;      // seconds without a new frame after which the listing is rewritten anyway
const MAX_NEW = 30;        // new frames per run: stays under the free plan's 50 outgoing requests
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS" };

async function pull(env) {
  const r = await fetch(IMS + "/he/radar_satellite", { headers: UA });
  if (!r.ok) throw new Error(`IMS listing: HTTP ${r.status}`);
  const d = (await r.json()).data;
  const colorbar = Object.values(d.radar_colorbar.items).map((i) => [i.color, +i.mark]).sort((a, b) => a[1] - b[1]);
  const listed = [];
  for (const it of d.types.IMSRadar || []) {
    if (!/\/IMSRadar4GIS_\d{12}_0\.png$/.test(it.file_name || "")) continue;
    listed.push({ id: it.forecast_time.replace(/\D/g, "").slice(0, 12), path: it.file_name });
  }
  listed.sort((a, b) => a.id.localeCompare(b.id));
  const prev = (await env.FRAMES.get("latest", "json")) || { frames: [], colorbar: [] };
  const have = new Set(prev.frames.map((f) => f.id));
  const frames = [];
  let added = 0;
  for (const it of listed) {
    if (!have.has(it.id)) {
      if (added >= MAX_NEW) continue;
      try {
        const fr = await fetch(IMS + it.path, { headers: UA });
        if (!fr.ok) throw new Error(`HTTP ${fr.status}`);
        const png = await fr.arrayBuffer();
        if (new TextDecoder().decode(png.slice(1, 4)) !== "PNG") throw new Error("not a PNG");
        await env.FRAMES.put("frame:" + it.id, png, { expirationTtl: KEEP });
        added++;
      } catch (e) {
        console.error(`frame ${it.id}: ${e.message}`);
        continue;           // not listed until it is stored; the next run tries again
      }
    }
    frames.push({ id: it.id });
  }
  const next = { updated: new Date().toISOString(), frames, colorbar };
  // KV write budget: the listing is written when a frame was added or the colour bar changed. An old frame leaving
  // the IMS listing is not worth a write of its own (it stays in KV for KEEP seconds and leaves the listing with the
  // next new frame), unless no new frame has come for STALE seconds.
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const stale = Date.now() - Date.parse(prev.updated || 0) > STALE * 1000;
  if (added || !same(prev.colorbar, colorbar) || (stale && !same(prev.frames, frames)))
    await env.FRAMES.put("latest", JSON.stringify(next));
  return { listed: listed.length, added, frames: frames.length };
}

let memo = null, memoAt = 0, listed = new Set();    // per-isolate: the listing, re-read from KV at most every 30 s
const held = new Map();         // per-isolate: frame id -> PNG bytes, for the frames in the listing
const FRAME_HEADERS = { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400, immutable" };

async function latest(env) {
  if (!memo || Date.now() - memoAt > 30_000) {
    memo = await env.FRAMES.get("latest"); memoAt = Date.now();
    try { listed = new Set(JSON.parse(memo).frames.map((f) => f.id)); } catch { listed = new Set(); }
    for (const id of held.keys()) if (!listed.has(id)) held.delete(id);
  }
  return memo;
}
async function frameBytes(env, id) {
  await latest(env);
  if (!listed.has(id)) return null;                     // not a current frame: no KV read
  if (!held.has(id)) {
    const png = await env.FRAMES.get("frame:" + id, "arrayBuffer");
    if (!png) return null;
    held.set(id, png);
  }
  return held.get(id);
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(pull(env).then((r) => console.log(JSON.stringify(r)), (e) => console.error(e.message)));
  },

  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    const send = (status, body, headers = {}) => new Response(body, { status, headers: { ...CORS, ...headers } });
    if (req.method === "OPTIONS") return send(204, null);
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "method not allowed");
    if (path === "/latest.json") {
      await latest(env);
      return memo ? send(200, memo, { "Content-Type": "application/json", "Cache-Control": "public, max-age=30" })
        : send(503, "no radar data yet");
    }
    const m = path.match(/^\/frame\/(\d{12})\.png$/);
    if (m) {
      const key = new Request(new URL(path, req.url), { method: "GET" });     // no query string: one cache entry per frame
      const hit = await caches.default.match(key).catch(() => null);
      if (hit) return hit;
      const png = await frameBytes(env, m[1]);
      if (!png) return send(404, "no such frame", { "Cache-Control": "no-store" });
      const res = send(200, png, FRAME_HEADERS);
      ctx.waitUntil(caches.default.put(key, res.clone()).catch(() => {}));
      return res;
    }
    if (path === "/") return send(200, "Nimbus Gap radar relay. Radar data: Israel Meteorological Service (ims.gov.il).");
    return send(404, "not found");
  },
};

export { pull };    // for the local smoke test
