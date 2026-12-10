// dev-relay — local stand-in for the public radar relay, for previewing index.html on this machine.
//
//   node dev-relay.mjs [port]        then open http://localhost:8787/
//
// The page cannot read ims.gov.il itself (IMS sends no cross-origin header), so something has to fetch the radar
// listing and frames and hand them on. In production that is a small hosted relay; this script does the same job
// on localhost and also serves the page. The feed it serves (the contract the page relies on):
//
//   GET /feed/latest.json      {fetched, frames: [{id: "YYYYMMDDHHMM"}], colorbar: [["#rrggbb", mm/h], ...]}
//                              frames = the last ~2 h, oldest first; id = Israel local time, as IMS lists it
//   GET /feed/frame/<id>.png   one frame: 940x940 PNG, transparent = no rain, colours = the colour bar's classes
//
// Nothing is stored on disk. The listing is cached for a minute and frames in memory, so IMS sees at most one
// listing request a minute and each frame once, however often the page reloads.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { extname } from "node:path";

const PORT = +process.argv[2] || 8787;
const IMS = "https://ims.gov.il";
const UA = { "User-Agent": "rain-relay/1 (rain radar relay)" };
const ROOT = new URL("./", import.meta.url);
// the page's own files: only these names, straight from this folder
const STATIC = /^\/(index\.html|app\.js|sw\.js|icon\.svg|manifest\.webmanifest|fonts\/[\w-]+\.woff2|icons\/[\w-]+\.png|docs\/[\w-]+\.(png|jpg))$/;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".png": "image/png", ".jpg": "image/jpeg" };

let listing = null, listedAt = 0;
const paths = new Map();    // frame id -> IMS path
const frames = new Map();   // frame id -> PNG bytes

async function latest() {
  if (listing && Date.now() - listedAt < 60_000) return listing;
  const r = await fetch(IMS + "/he/radar_satellite", { headers: UA });
  if (!r.ok) throw new Error(`IMS listing: HTTP ${r.status}`);
  const d = (await r.json()).data;
  const colorbar = Object.values(d.radar_colorbar.items).map((i) => [i.color, +i.mark]).sort((a, b) => a[1] - b[1]);
  const ids = [];
  for (const it of d.types.IMSRadar || []) {
    if (!/\/IMSRadar4GIS_\d{12}_0\.png$/.test(it.file_name || "")) continue;
    const id = it.forecast_time.replace(/\D/g, "").slice(0, 12);
    paths.set(id, it.file_name);
    ids.push(id);
  }
  ids.sort();
  for (const id of [...frames.keys()]) if (!ids.includes(id)) { frames.delete(id); paths.delete(id); }
  listing = { fetched: new Date().toISOString(), frames: ids.map((id) => ({ id })), colorbar };
  listedAt = Date.now();
  return listing;
}

async function frame(id) {
  if (frames.has(id)) return frames.get(id);
  if (!paths.has(id)) await latest();
  if (!paths.has(id)) return null;
  const r = await fetch(IMS + paths.get(id), { headers: UA });
  if (!r.ok) throw new Error(`IMS frame ${id}: HTTP ${r.status}`);
  const png = Buffer.from(await r.arrayBuffer());
  if (png.subarray(1, 4).toString() !== "PNG") throw new Error(`IMS frame ${id}: not a PNG`);
  frames.set(id, png);
  return png;
}

createServer(async (req, res) => {
  const send = (code, type, body, cache = "no-store") => {
    res.writeHead(code, { "Content-Type": type, "Access-Control-Allow-Origin": "*", "Cache-Control": cache });
    res.end(body);
  };
  try {
    const path = new URL(req.url, "http://x").pathname;
    const m = path.match(/^\/feed\/frame\/(\d{12})\.png$/);
    const file = path === "/" ? "/index.html" : path;
    if (STATIC.test(file)) return send(200, TYPES[extname(file)], await readFile(fileURLToPath(new URL("." + file, ROOT))));
    if (path === "/feed/latest.json") return send(200, "application/json", JSON.stringify(await latest()), "max-age=30");
    if (m) {
      const png = await frame(m[1]);
      return png ? send(200, "image/png", png, "max-age=86400, immutable") : send(404, "text/plain", "no such frame");
    }
    send(404, "text/plain", "not found");
  } catch (e) {
    console.error(e.message);
    send(502, "text/plain", "radar feed unavailable");
  }
}).listen(PORT, "127.0.0.1", () => console.log(`rain demo: http://localhost:${PORT}/`));
