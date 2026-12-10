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
// Free-tier budget: about 290 new frames a day, so about 580 KV writes (limit 1,000); IMS sees one listing
// request per run and each frame once, however many people use the page.
// Radar data: Israel Meteorological Service (ims.gov.il), passed on under its terms of use (ims.gov.il/he/termOfuse).

const IMS = "https://ims.gov.il";
const UA = { "User-Agent": "nimbus-gap-relay/1 (rain radar relay)" };
const KEEP = 3 * 3600;      // seconds a frame stays in KV (the listing covers ~2 h)
const MAX_NEW = 30;         // new frames per run: stays under the free plan's 50 outgoing requests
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
  if (JSON.stringify([prev.frames, prev.colorbar]) !== JSON.stringify([frames, colorbar]))
    await env.FRAMES.put("latest", JSON.stringify(next));     // written only when something changed (KV write budget)
  return { listed: listed.length, added, frames: frames.length };
}

let memo = null, memoAt = 0;    // per-isolate: spares KV reads when many people ask at once

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(pull(env).then((r) => console.log(JSON.stringify(r)), (e) => console.error(e.message)));
  },

  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    const send = (status, body, headers = {}) => new Response(body, { status, headers: { ...CORS, ...headers } });
    if (req.method === "OPTIONS") return send(204, null);
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "method not allowed");
    if (path === "/latest.json") {
      if (!memo || Date.now() - memoAt > 30_000) { memo = await env.FRAMES.get("latest"); memoAt = Date.now(); }
      return memo ? send(200, memo, { "Content-Type": "application/json", "Cache-Control": "public, max-age=30" })
        : send(503, "no radar data yet");
    }
    const m = path.match(/^\/frame\/(\d{12})\.png$/);
    if (m) {
      const png = await env.FRAMES.get("frame:" + m[1], "arrayBuffer");
      return png ? send(200, png, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400, immutable" })
        : send(404, "no such frame");
    }
    if (path === "/") return send(200, "Nimbus Gap radar relay. Radar data: Israel Meteorological Service (ims.gov.il).");
    return send(404, "not found");
  },
};

export { pull };    // for the local smoke test
