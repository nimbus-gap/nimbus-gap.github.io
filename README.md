<p align="center">
  <a href="https://nimbus-gap.github.io/"><img src="docs/hero.png" alt="Nimbus Gap: step out between the showers" width="100%"></a>
</p>

<p align="center">
  <a href="https://nimbus-gap.github.io/"><b>Open the app →</b></a>
  &nbsp;·&nbsp; free &nbsp;·&nbsp; no account &nbsp;·&nbsp; works on any phone or computer
</p>

# Nimbus Gap

Pick a spot in Israel and say how long you'll be out. Nimbus Gap reads the live rain radar of the Israel
Meteorological Service (IMS) and tells you when there is a dry gap long enough for your walk, run or errand.

> An unofficial hobby project. It is an estimate and can be wrong; don't use it for safety decisions. For official
> forecasts and warnings see [ims.gov.il](https://ims.gov.il).

## What you get

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/shot-timeline.png" alt="Rain timeline with the next clear slot marked in green">
      <h3>When to go</h3>
      Rain at your spot for the last hour and the next two. Grey is what fell, blue is the estimate, and the green
      box is the next slot that fits your walk.
    </td>
    <td width="33%" valign="top">
      <img src="docs/shot-radar.png" alt="Radar map with rain approaching a pinned spot">
      <h3>See it coming</h3>
      An animated radar map of the last two hours, plus estimated frames for the hour ahead, so you can see where
      the rain is heading.
    </td>
    <td width="33%" valign="top">
      <img src="docs/shot-watch.png" alt="A running watch that found a clear slot">
      <h3>Get told</h3>
      Raining now? Start a watch. You get a notification when a long enough gap opens, and another if it moves or
      closes.
    </td>
  </tr>
</table>

- **Your places.** Save home, work or anywhere else by address, by a tap on the map, or use where you are now.
- **Your idea of dry.** Decide whether light drizzle counts, and how much.
- **Your walk.** Five minutes to an hour and a half.
- **English or Hebrew.** The page opens in your browser's language; a button at the top switches.

## How it works

```mermaid
flowchart LR
  IMS["IMS rain radar<br>new image every 5 min"] -->|copied every 2 min| Relay["Relay<br>Cloudflare Worker"]
  Relay -->|last 2 hours of images| Page["The page<br>in your browser"]
  Page --> Out["Rain estimate for your spot,<br>clear slot, watch"]
```

- **The page** (`index.html` and `app.js`) is static files only. It measures how the rain moved over the last 15 minutes or so and
  assumes it keeps moving the same way. The estimate for your spot, the search for a clear slot and the watch all
  run in your browser.
- **The relay** (`relay/`) is a small Cloudflare Worker. Browsers are not allowed to read the IMS site directly, so
  the relay copies the radar images and serves them to the page. It computes nothing and never sees anyone's
  location.

Expect the estimate to be useful for 30 to 45 minutes ahead and rough beyond an hour: showers grow, fade and turn.
Radar images arrive 5 to 12 minutes after they are taken, and the page says so when the radar is late.

## Privacy

- No accounts, no cookies, no analytics.
- Your places and settings are saved in your browser's local storage, and nowhere else.
- Your current location and the spots you tap on the map are never sent anywhere.
- What you type in the address search goes from your browser to [Photon](https://photon.komoot.io), with your area
  rounded to about 10 km so that nearby results come first.
- Map images come from OpenStreetMap's tile servers, which see which part of the map you look at.
- The radar images and the map library (Leaflet, checked against a fixed fingerprint) are delivered by Cloudflare,
  and the page itself by GitHub Pages. Like any website, each of these sees your IP address. The font is served
  from the page's own folder.
- The page carries a content security policy: it can only run its own code and the map library, and can only talk
  to the relay and to Photon.
- A watch runs in the open page, so notifications only arrive while the page stays open. On a phone it may stop
  when the screen is off.

## Run it yourself

Needs Node 18 or later; there are no packages to install.

```
node dev-relay.mjs
```

Then open <http://localhost:8787/>. `dev-relay.mjs` serves the page and stands in for the relay.

To deploy your own copy:

1. **Relay:** in `relay/`, follow the steps at the top of `wrangler.toml`.
2. **Page:** set your relay's address in `FEED` at the top of `app.js` and in `connect-src` in the
   `Content-Security-Policy` line of `index.html`, then publish the repository root as a static site (for example
   GitHub Pages).

## Credits and terms

- **Radar data:** Israel Meteorological Service (IMS), used under its
  [terms of use](https://ims.gov.il/he/termOfuse) (the Hebrew text, which allows copying, distribution and derived
  works with a prominent credit). IMS bears no responsibility for the data or its use and is not a party to this
  project.
- **Map and address data:** © OpenStreetMap contributors. Address search by Photon (Komoot). Map library: Leaflet.
- **Typeface:** Rubik, © The Rubik Project Authors, under the SIL Open Font License ([`fonts/OFL.txt`](fonts/OFL.txt)).
- **Code:** MIT licence, see [`LICENSE`](LICENSE); it covers the code only, and [`NOTICE`](NOTICE) lists what belongs to others. Provided as is, with no warranty.
