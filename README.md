# Nimbus Gap

Find a dry gap in the rain: a short-range rain estimate for any spot in Israel, worked out from the Israel
Meteorological Service (IMS) rain radar.

Pick a place and the page shows whether it is raining there now, a timeline of the last hour and the next two, and the
next window that is dry (or nearly dry) for the length of your walk. It can also watch for you and notify you when a
window opens.

This is an unofficial hobby project. It is an estimate and can be wrong; do not use it for safety decisions. For
official forecasts and warnings see [ims.gov.il](https://ims.gov.il).

## How it works

- **The page** (`index.html`) is one static file. It downloads the last two hours of radar images, measures how the
  rain moved between them, and assumes it keeps moving the same way. The estimate for your spot, the dry-window
  search and the watch all run in your browser.
- **The relay** (`relay/`) is a small Cloudflare Worker. Browsers are not allowed to read the IMS site directly, so
  the relay copies the radar listing and images every two minutes and serves them to the page. It computes nothing
  and never sees anyone's location.
- **Your data** stays on your device. Places and settings are saved in the browser's local storage. There are no
  accounts, cookies or analytics. Address searches go from your browser to [Photon](https://photon.komoot.io), and
  map images come from OpenStreetMap's tile servers.

Expect the estimate to be useful for 30 to 45 minutes ahead and rough beyond an hour: showers grow, fade and turn.
Radar images arrive 5 to 12 minutes after they are taken, and the page says so when the radar is late.

## Run it locally

Needs Node 18 or later; no packages to install.

```
node dev-relay.mjs
```

Then open <http://localhost:8787/>. `dev-relay.mjs` serves the page and stands in for the relay.

## Deploy

1. **Relay:** in `relay/`, follow the steps at the top of `wrangler.toml`.
2. **Page:** set the relay's address in `window.RAIN_FEED` near the top of `index.html`, then publish the repository
   root as a static site (for example GitHub Pages).

## Credits and terms

- Radar data: Israel Meteorological Service (IMS), used under its
  [terms of use](https://ims.gov.il/he/termOfuse). IMS bears no responsibility for the data or its use and is not a
  party to this project.
- Map and address data: © OpenStreetMap contributors. Address search: Photon by Komoot. Map library: Leaflet.
- Code: MIT licence, see `LICENSE`. Provided as is, with no warranty.
