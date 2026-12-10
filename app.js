"use strict";
// Nimbus Gap: the page's code. See the comment at the top of index.html for what runs where.
//
// Base URL of the radar relay. On this machine dev-relay.mjs serves it next to the page; in production it is the
// Cloudflare Worker in relay/. A copy with its own relay sets its address here and in connect-src in index.html.
const FEED = ["localhost", "127.0.0.1"].includes(location.hostname) ? "feed" : "https://nimbus-gap-relay.nimbus-gap.workers.dev";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MIN = 60000;
function setHTML(el, html) {       // only touch the DOM when the markup changed, so focus isn't lost every minute
  if (el._html !== html) { el._html = html; el.innerHTML = html; }
}

// ── radar geometry and limits (bounds from IMS's own map code; the image is Web-Mercator)
const N = 34.5318966003582659, E = 37.864813247553009, S_ = 29.4468656950938161, W = 31.7662931774178858;
const BOUNDS = [[N, E], [S_, W]];
const ISRAEL = { s: 29.4, w: 34.2, n: 33.4, e: 35.95 };   // where a place may be: the area the radar covers well
const HORIZON = 120, HISTORY = 120, STALE_MIN = 20;       // minutes: estimate ahead, observed behind, "radar is late"
const LEVELS = [0.1, 0.2, 0.7, 1.2, 2];
const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
const toPx = (lat, lon, size) => [(lon - W) / (E - W) * size, (merc(N) - merc(lat)) / (merc(N) - merc(S_)) * size];
const kmPerPx = (size, lat = 32) => (E - W) / size * 111.32 * Math.cos(lat * Math.PI / 180);
const confidence = (lead) => lead <= 30 ? "high" : lead <= 60 ? "medium" : "low";
const inIsrael = (lat, lon) => lat >= ISRAEL.s && lat <= ISRAEL.n && lon >= ISRAEL.w && lon <= ISRAEL.e;

// ── time: the feed's frame ids are Israel local time; everything is shown in Israel time, wherever the visitor is
const IL = "Asia/Jerusalem";
const hmFmt = new Intl.DateTimeFormat("en-GB", { timeZone: IL, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const partsFmt = new Intl.DateTimeFormat("en-GB", { timeZone: IL, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const iso = (s) => "⁦" + s + "⁩";      // keeps "00:06–00:31" and "~01:04" in that order inside Hebrew text
const hmRaw = (ms) => ms == null ? "" : hmFmt.format(ms);
const hm = (ms) => ms == null ? "" : iso(hmRaw(ms));
const about = (ms) => iso("~" + hmRaw(ms));
const range = (a, b) => iso(`${hmRaw(a)}–${hmRaw(b)}`);
const mins = (ms) => Math.round((ms - Date.now()) / MIN);
function ilOffset(ms) {            // Israel's offset from UTC at that instant, in ms
  const p = Object.fromEntries(partsFmt.formatToParts(ms).filter((x) => x.type !== "literal").map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / MIN) * MIN;
}
function idToMs(id) {              // "YYYYMMDDHHMM" (Israel) → epoch ms
  const wall = Date.UTC(+id.slice(0, 4), +id.slice(4, 6) - 1, +id.slice(6, 8), +id.slice(8, 10), +id.slice(10, 12));
  return wall - ilOffset(wall - 2 * 3600e3);
}

// ── what this browser remembers (and nothing else does). No place is ever preset.
const KEY = "nimbus-gap.v1";
const cfg = { places: [], where: null, walk: 25, span: 60, radius: 1.2, drizzle_ok: true, dry_max: 0.7, watch: null, lang: null };
try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch {}
if (!Array.isArray(cfg.places)) cfg.places = [];
if (!LEVELS.includes(cfg.dry_max)) cfg.dry_max = 0.7;
if (cfg.lang !== "he" && cfg.lang !== "en") cfg.lang = /^(he|iw)\b/i.test(navigator.language || "") ? "he" : "en";
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch {} };

// ── words: English and Hebrew. A value is a string or a function of the things it mentions.
const STR = {
  en: {
    app_name: "Nimbus Gap", other_lang: "עברית", loading: "Loading radar…", credit_pre: "Radar data:", ims_name: "Israel Meteorological Service (IMS)",
    places: "Places", chart_aria: "Rain timeline", lg_observed: "observed", lg_estimate: "estimate", lg_slot: "clear slot",
    drizzle_check: "Count light drizzle as clear", upto: "Up to (mm/h)", walk: "Walk length", shorter: "Shorter", longer: "Longer",
    span: "Start within", span30: "30 min", span60: "1 h", span90: "1.5 h", span120: "2 h",
    span_note: "The walk has to start within this time. A watch keeps looking for this long.",
    go: "🔔 Notify me of a clear slot", done: "✓ Done", map_title: "Radar map", rl_title: "Rain intensity (mm/h)", rl_ends: "light → heavy",
    play: "Play", pause: "Pause", latest_frame: "Latest frame", latest_frame_tip: "Latest radar frame", now_btn: "Now",
    now_tip: "Estimated radar for this minute", frame: "Frame", fcast: "Estimated frames (+1 h)", radius: "Radius", km: "km",
    source_freq: ", a new image about every 5 minutes.",
    source_note: "This is an unofficial page: the estimates and slots are its own processing. IMS bears no responsibility for the data or its use and is not a party to this publication.",
    about_sum: "About, accuracy and privacy", undo: "Undo", back: "Back", close: "Close", clear: "Clear",
    add_place: "Add a place", add_place_sub: "Search an address or use where you are", search_ph: "Search an address or a place",
    search_aria: "Search an address", suggestions: "Suggestions", use_here: "Use my current location",
    use_here_sub: "Where this device is now. It is not sent anywhere.", use_map: "Choose on the map", use_map_sub: "Tap the spot on the radar map",
    search_note: "Address search: © OpenStreetMap contributors, by Photon (Komoot). What you type is sent to Photon, with your area rounded to about 10 km. If the house isn't found, pick the street and move the pin.",
    change: "Change", name: "Name", type: "Type", kind_home: "🏠 Home", kind_work: "💼 Work", kind_other: "⭐ Other",
    saved_here: "Saved in this browser only.", delete: "Delete", save: "Save", name_ph: "e.g. Mom's, Gym, Park",
    def_home: "Home", def_work: "Work", your_location: "your location", my_location: "📍 My location", add: "＋ Add", edit_places: "Edit places",
    dirs: ["N", "NE", "E", "SE", "S", "SW", "W", "NW"],
    levels: { 0.1: "faintest drizzle", 0.2: "faint drizzle", 0.7: "light drizzle", 1.2: "light rain", 2: "rain" },
    conf: { high: "confidence high", medium: "confidence medium", low: "confidence low" },
    min: (n) => `${n} min`, mmh: "mm/h",
    radar_line: (time, age) => `Radar ${time} (${age} min ago)`, moving: (dir, kmh) => ` · rain moving ${dir} at ${kmh} km/h`,
    late: " · late, estimate unreliable", feed_down: "radar feed unavailable",
    chart_title: (place) => `Rain at <span dir="auto">${place}</span>: last hour and next two`,
    feed_unreachable: "The radar feed can't be reached right now.", reading: "Reading the radar…",
    first_big: "Where should we check?", first_sub: "Pick a spot in Israel to see when the rain leaves a gap.",
    first_here: "📍 Use my location", first_search: "🔍 Search an address", first_map: "🗺️ Pick on the map",
    radar_down: "Radar unavailable", radar_down_sub: "The radar feed can't be reached right now. It will be tried again in a minute.",
    now_none: "No radar reading", now_dry: "Dry now", now_drizzle: "Light drizzle now", now_rain: (mm) => `Rain now (${mm} mm/h)`, now_heavy: (mm) => `Heavy rain now (${mm} mm/h)`,
    stale: "The radar is late, so this may be out of date.",
    no_window: (walk, span) => `No clear ${walk}-min window starting in the next ${span} min`,
    dry_span: (wet, until, through) => (wet ? "no real rain" : "dry") + (until ? ` until ${about(until)}` : ` until at least ${about(through)}`),
    good_to_go: (what) => `Good to go: ${what}`,
    next_slot: (wet, n) => `Next ${wet ? "clear" : "dry"} slot in ${n} min`,
    slot_word: (wet) => wet ? "Clear slot" : "Dry slot", wet_drizzle: "🌦️ light drizzle at times", wet_rain: "🌧️ light rain at times",
    rain_again: (t) => `rain again ${about(t)}`, no_slot_line: (walk, span) => `No ${walk}-min clear slot starting within ${span} min.`,
    lvl_on: (lv, name) => `Clear slots may have up to ${lv} mm/h (${name}); they say so when they do.`, lvl_off: "Only fully dry slots count.",
    lvl_watch: " The running watch keeps the setting it started with.", limit_lbl: (lv) => `dashed = allowed up to ${lv} mm/h`,
    drizzle_on: (lv, name) => `🌦️ Drizzle counts as clear: up to ${lv} mm/h (${name}) · change`, drizzle_off: "☀️ Fully dry only: drizzle doesn't count · change",
    pin_cancel: "Tap the map… (cancel)", pin_move: (name) => `Move the ${name} pin`, now: "now",
    n_stopped: "🌧️ Stopped watching", n_stopped_late: "The radar feed was late, so no slot could be checked.",
    n_headsup: "☔ Heads-up", n_headsup_body: (t) => `rain now due ${about(t)}, before the walk window ends.`,
    n_cancelled: "☔ Slot cancelled", n_cancelled_body: (t) => `rain moved in. Still watching until ${hm(t)}.`,
    n_later: "⏩ Slot moved: ", n_earlier: "⏪ Earlier slot: ",
    n_none: "🌧️ No clear slot", n_none_body: (walk, t) => `no clear ${walk}-min window by ${hm(t)}. Stopped watching.`,
    n_go: "✅ Go now", n_slot: (wet, label) => `✅ ${wet ? "Clear" : "Dry"} slot ${label}`, in_min: (n) => `in ${n} min`,
    st: { late: "radar data is late; waiting for a fresh image", walk_over: "walk window over", time_over: "watch time over",
      looking: "watching for a clear window", done: "done", starting: "starting", walk: (l) => `walk window ${l}`, slot: (l) => `slot ${l}` },
    w_until: (t) => `Watching until ${hm(t)}`, w_ended: "Watch ended", w_looking: "⏳ Looking for a clear window…", w_nothing: "No slot was found",
    w_walk: (n) => `${n}-min walk`, w_notif_on: "You'll get a notification on this device. ",
    w_notif_off: "Notifications are off in this browser, so alerts only show on this page. ",
    w_keep_open: "Keep this page open: the watch runs here, and on a phone it may stop when the screen is off.",
    f_now: "now (estimated)", f_est: (n) => `estimate +${n}′`, f_latest: (n) => `latest · ${n}′ ago`, f_none: "no frames yet",
    t_deleted: (n) => `Deleted ${n}`, t_locating: "Getting your location…", t_no_geo: "Location isn't available in this browser",
    t_outside: "The radar only covers Israel, and you seem to be outside it", t_geo_fail: (m) => "Couldn't get your location: " + m,
    t_inside: "Pick a spot inside Israel", t_pin_moved: (n) => `${n.charAt(0).toUpperCase() + n.slice(1)} pin moved`,
    t_tap_new: "Tap the map at the place", t_tap_pin: (n) => `Tap the map where ${n} is`, t_need_name: "Give the place a name",
    t_saved: (n) => `${n} saved`, t_stopped: "Stopped watching", t_watching: (n) => `Watching for ${n} min`,
    t_no_motion: "No motion estimate yet: showing the latest frame",
    search_down: "Address search is unavailable right now", no_matches: "No matches. Try a street and city, or pick on the map.",
    s_list: "Your places", s_change: (n) => `Change address: ${n}`, s_add_home: "Add home", s_add_work: "Add work", s_add: "Add a place",
    s_edit: "Edit place", s_save: "Save place", no_places: "No places yet.", del_aria: (n) => `Delete ${n}`,
    pinned: "Pinned spot", cur_loc: "Current location", replaces: (kind, what) => `Replaces your current ${kind} (${what}).`,
    about: [
      "<b>How it works.</b> The page looks at how the rain on the radar moved over the last 15 minutes or so and assumes it keeps moving the same way. Times are Israel time.",
      "<b>It can be wrong.</b> Showers grow, fade and turn. Expect it to be useful for 30 to 45 minutes ahead and rough beyond an hour.",
      "<b>The data can be late or missing.</b> Radar images arrive 5 to 12 minutes after they are taken, and the feed can stop without notice. The page says so when the radar is late.",
      "<b>Not for safety decisions.</b> For floods, storms and warnings use the official IMS forecasts and alerts.",
      "<b>No warranty.</b> A free hobby tool, provided as is; you use it at your own risk.",
      "<b>Notifications.</b> A watch runs in this page, so it only works while the page stays open. On a phone it may stop when the screen is off or the browser is in the background.",
      "<b>Privacy.</b> No accounts, no cookies, no tracking. Your places are saved only in this browser, and the estimate and the watch are computed on your device. Your current location and the spots you tap on the map are never sent anywhere. What you type in the address search is sent to Photon (Komoot), with your area rounded to about 10 km so that nearby results come first. The map pictures come from OpenStreetMap's servers, which see which part of the map you look at. The radar images and the map library are delivered by Cloudflare, and the page itself by GitHub Pages. Like any website, each of these sees your IP address.",
      "<b>Credits.</b> Radar: Israel Meteorological Service. Map and address data: © OpenStreetMap contributors; address search by Photon (Komoot); map library: Leaflet; typeface: Rubik.",
    ],
    foot: 'Radar data: Israel Meteorological Service (IMS). Estimate only: it can be wrong. Not for safety decisions; for official forecasts and warnings see <a href="https://ims.gov.il" rel="noopener" target="_blank">ims.gov.il</a>.',
  },
  he: {
    app_name: "נימבוס גאפ", other_lang: "English", loading: "טוען מכ״ם…", credit_pre: "נתוני מכ״ם:", ims_name: "השירות המטאורולוגי הישראלי",
    places: "מקומות", chart_aria: "ציר הזמן של הגשם", lg_observed: "נמדד", lg_estimate: "הערכה", lg_slot: "חלון פנוי",
    drizzle_check: "טפטוף קל נחשב פנוי", upto: "עד (מ״מ/שעה)", walk: "משך ההליכה", shorter: "קצר יותר", longer: "ארוך יותר",
    span: "יציאה בתוך", span30: "30 דק׳", span60: "שעה", span90: "שעה וחצי", span120: "שעתיים",
    span_note: "ההליכה צריכה להתחיל בתוך הזמן הזה. מעקב ממשיך לחפש למשך הזמן הזה.",
    go: "🔔 הודיעו לי כשיש חלון פנוי", done: "✓ סיימתי", map_title: "מפת מכ״ם", rl_title: "עוצמת הגשם (מ״מ/שעה)", rl_ends: "קל ← חזק",
    play: "הפעלה", pause: "השהיה", latest_frame: "התמונה האחרונה", latest_frame_tip: "תמונת המכ״ם האחרונה", now_btn: "עכשיו",
    now_tip: "מכ״ם משוער לדקה הזאת", frame: "תמונה", fcast: "תמונות משוערות (+שעה)", radius: "רדיוס", km: "ק״מ",
    source_freq: ", תמונה חדשה בערך כל 5 דקות.",
    source_note: "זהו עמוד לא רשמי: ההערכות והחלונות הם עיבוד של העמוד עצמו. השירות המטאורולוגי אינו אחראי לנתונים או לשימוש בהם ואינו צד לפרסום זה.",
    about_sum: "על העמוד, דיוק ופרטיות", undo: "ביטול", back: "חזרה", close: "סגירה", clear: "ניקוי",
    add_place: "הוספת מקום", add_place_sub: "חיפוש כתובת או שימוש במיקום הנוכחי", search_ph: "חיפוש כתובת או מקום",
    search_aria: "חיפוש כתובת", suggestions: "הצעות", use_here: "שימוש במיקום הנוכחי",
    use_here_sub: "איפה שהמכשיר נמצא עכשיו. המיקום לא נשלח לשום מקום.", use_map: "בחירה במפה", use_map_sub: "הקישו על הנקודה במפת המכ״ם",
    search_note: "חיפוש כתובות: © תורמי OpenStreetMap, באמצעות Photon (Komoot). מה שמקלידים נשלח ל-Photon, יחד עם האזור שלכם בעיגול של כ-10 ק״מ. אם הבית לא נמצא, בחרו את הרחוב והזיזו את הסיכה.",
    change: "שינוי", name: "שם", type: "סוג", kind_home: "🏠 בית", kind_work: "💼 עבודה", kind_other: "⭐ אחר",
    saved_here: "נשמר בדפדפן הזה בלבד.", delete: "מחיקה", save: "שמירה", name_ph: "למשל: אמא, חדר כושר, פארק",
    def_home: "בית", def_work: "עבודה", your_location: "המיקום שלך", my_location: "📍 המיקום שלי", add: "＋ הוספה", edit_places: "עריכת מקומות",
    dirs: ["צפון", "צפון-מזרח", "מזרח", "דרום-מזרח", "דרום", "דרום-מערב", "מערב", "צפון-מערב"],
    levels: { 0.1: "טפטוף קלוש מאוד", 0.2: "טפטוף קלוש", 0.7: "טפטוף קל", 1.2: "גשם קל", 2: "גשם" },
    conf: { high: "ודאות גבוהה", medium: "ודאות בינונית", low: "ודאות נמוכה" },
    min: (n) => `${n} דק׳`, mmh: "מ״מ/ש׳",
    radar_line: (time, age) => `מכ״ם ${time} (לפני ${age} דק׳)`, moving: (dir, kmh) => ` · הגשם נע ל${dir}, ${kmh} קמ״ש`,
    late: " · מתעכב, ההערכה לא אמינה", feed_down: "אין חיבור לנתוני המכ״ם",
    chart_title: (place) => `<span dir="auto">${place}</span> · גשם: שעה אחורה ושעתיים קדימה`,
    feed_unreachable: "לא ניתן להגיע לנתוני המכ״ם כרגע.", reading: "קורא את המכ״ם…",
    first_big: "איפה לבדוק?", first_sub: "בחרו מקום בישראל כדי לראות מתי יש הפוגה בגשם.",
    first_here: "📍 המיקום שלי", first_search: "🔍 חיפוש כתובת", first_map: "🗺️ בחירה במפה",
    radar_down: "המכ״ם לא זמין", radar_down_sub: "לא ניתן להגיע לנתוני המכ״ם כרגע. ננסה שוב בעוד דקה.",
    now_none: "אין קריאת מכ״ם", now_dry: "יבש עכשיו", now_drizzle: "טפטוף קל עכשיו", now_rain: (mm) => `גשם עכשיו (${mm} מ״מ/שעה)`, now_heavy: (mm) => `גשם חזק עכשיו (${mm} מ״מ/שעה)`,
    stale: "המכ״ם מתעכב, ייתכן שהמידע לא מעודכן.",
    no_window: (walk, span) => `אין חלון פנוי של ${walk} דק׳ שמתחיל ב-${span} הדקות הקרובות`,
    dry_span: (wet, until, through) => (wet ? "בלי גשם של ממש" : "יבש") + (until ? ` עד ${about(until)}` : ` לפחות עד ${about(through)}`),
    good_to_go: (what) => `אפשר לצאת: ${what}`,
    next_slot: (wet, n) => `החלון ${wet ? "הפנוי" : "היבש"} הבא בעוד ${n} דק׳`,
    slot_word: (wet) => wet ? "חלון פנוי" : "חלון יבש", wet_drizzle: "🌦️ טפטוף קל לפרקים", wet_rain: "🌧️ גשם קל לפרקים",
    rain_again: (t) => `שוב גשם ${about(t)}`, no_slot_line: (walk, span) => `אין חלון פנוי של ${walk} דק׳ שמתחיל בתוך ${span} דק׳.`,
    lvl_on: (lv, name) => `חלון פנוי יכול לכלול עד ${lv} מ״מ/שעה (${name}); כשזה קורה, זה מצוין בו.`, lvl_off: "רק חלונות יבשים לגמרי נחשבים.",
    lvl_watch: " המעקב הפעיל ממשיך עם ההגדרה שהתחיל איתה.", limit_lbl: (lv) => `קו מקווקו = מותר עד ${lv} מ״מ/שעה`,
    drizzle_on: (lv, name) => `🌦️ טפטוף נחשב פנוי: עד ${lv} מ״מ/שעה (${name}) · שינוי`, drizzle_off: "☀️ יבש לגמרי בלבד: טפטוף לא נחשב · שינוי",
    pin_cancel: "הקישו על המפה… (ביטול)", pin_move: (name) => `הזזת הסיכה: ${name}`, now: "עכשיו",
    n_stopped: "🌧️ המעקב הופסק", n_stopped_late: "המכ״ם התעכב, ולכן לא ניתן היה לבדוק חלון.",
    n_headsup: "☔ שימו לב", n_headsup_body: (t) => `גשם צפוי כבר ב-${about(t)}, לפני סוף חלון ההליכה.`,
    n_cancelled: "☔ החלון בוטל", n_cancelled_body: (t) => `הגשם נכנס. המעקב ממשיך עד ${hm(t)}.`,
    n_later: "⏩ החלון זז: ", n_earlier: "⏪ חלון מוקדם יותר: ",
    n_none: "🌧️ אין חלון פנוי", n_none_body: (walk, t) => `אין חלון פנוי של ${walk} דק׳ עד ${hm(t)}. המעקב הופסק.`,
    n_go: "✅ אפשר לצאת", n_slot: (wet, label) => `✅ חלון ${wet ? "פנוי" : "יבש"} ${label}`, in_min: (n) => `בעוד ${n} דק׳`,
    st: { late: "המכ״ם מתעכב; ממתין לתמונה חדשה", walk_over: "חלון ההליכה הסתיים", time_over: "זמן המעקב הסתיים",
      looking: "מחפש חלון פנוי", done: "הסתיים", starting: "מתחיל", walk: (l) => `חלון הליכה ${l}`, slot: (l) => `חלון ${l}` },
    w_until: (t) => `מעקב עד ${hm(t)}`, w_ended: "המעקב הסתיים", w_looking: "⏳ מחפש חלון פנוי…", w_nothing: "לא נמצא חלון",
    w_walk: (n) => `הליכה של ${n} דק׳`, w_notif_on: "תתקבל התראה במכשיר הזה. ",
    w_notif_off: "ההתראות כבויות בדפדפן הזה, ולכן העדכונים יופיעו רק בעמוד. ",
    w_keep_open: "השאירו את העמוד פתוח: המעקב רץ כאן, ובטלפון הוא עלול להיפסק כשהמסך כבוי.",
    f_now: "עכשיו (משוער)", f_est: (n) => `הערכה +${n}′`, f_latest: (n) => `אחרונה · לפני ${n}′`, f_none: "אין עדיין תמונות",
    t_deleted: (n) => `נמחק: ${n}`, t_locating: "מאתר את המיקום…", t_no_geo: "שירותי מיקום לא זמינים בדפדפן הזה",
    t_outside: "המכ״ם מכסה רק את ישראל, ונראה שאתם מחוץ לה", t_geo_fail: (m) => "לא הצלחנו לקבל את המיקום: " + m,
    t_inside: "בחרו נקודה בתוך ישראל", t_pin_moved: (n) => `הסיכה הוזזה: ${n}`,
    t_tap_new: "הקישו על המקום במפה", t_tap_pin: (n) => `הקישו במפה על המיקום של ${n}`, t_need_name: "תנו שם למקום",
    t_saved: (n) => `${n} נשמר`, t_stopped: "המעקב הופסק", t_watching: (n) => `מעקב למשך ${n} דק׳`,
    t_no_motion: "עדיין אין הערכת תנועה: מוצגת התמונה האחרונה",
    search_down: "חיפוש הכתובות לא זמין כרגע", no_matches: "אין תוצאות. נסו רחוב ועיר, או בחרו במפה.",
    s_list: "המקומות שלך", s_change: (n) => `שינוי כתובת: ${n}`, s_add_home: "הוספת בית", s_add_work: "הוספת עבודה", s_add: "הוספת מקום",
    s_edit: "עריכת מקום", s_save: "שמירת מקום", no_places: "אין עדיין מקומות.", del_aria: (n) => `מחיקת ${n}`,
    pinned: "נקודה שנבחרה במפה", cur_loc: "המיקום הנוכחי", replaces: (kind, what) => `יחליף את המקום ששמור עכשיו בתור ${kind} (${what}).`,
    about: [
      "<b>איך זה עובד.</b> העמוד בודק איך הגשם זז במכ״ם ברבע השעה האחרונה בערך, ומניח שהוא ימשיך לנוע באותו כיוון. השעות הן לפי שעון ישראל.",
      "<b>זה יכול לטעות.</b> ממטרים מתחזקים, נחלשים ומשנים כיוון. ההערכה שימושית ל-30 עד 45 דקות קדימה, וגסה מעבר לשעה.",
      "<b>הנתונים יכולים להתעכב או לחסור.</b> תמונות המכ״ם מגיעות 5 עד 12 דקות אחרי שצולמו, והן יכולות להיפסק בלי התראה. העמוד מציין כשהמכ״ם מתעכב.",
      "<b>לא להחלטות בטיחות.</b> לשיטפונות, סערות ואזהרות יש להשתמש בתחזיות ובהתרעות הרשמיות של השירות המטאורולוגי.",
      "<b>ללא אחריות.</b> כלי חינמי של תחביב, כמות שהוא; השימוש על אחריותכם.",
      "<b>התראות.</b> המעקב רץ בעמוד הזה, ולכן הוא עובד רק כשהעמוד פתוח. בטלפון הוא עלול להיפסק כשהמסך כבוי או כשהדפדפן ברקע.",
      "<b>פרטיות.</b> בלי חשבונות, בלי עוגיות, בלי מעקב. המקומות שלכם נשמרים רק בדפדפן הזה, וההערכה והמעקב מחושבים במכשיר שלכם. המיקום הנוכחי שלכם והנקודות שאתם מקישים עליהן במפה לא נשלחים לשום מקום. מה שמקלידים בחיפוש הכתובות נשלח ל-Photon (Komoot), יחד עם האזור שלכם בעיגול של כ-10 ק״מ, כדי שתוצאות קרובות יופיעו קודם. תמונות המפה מגיעות מהשרתים של OpenStreetMap, שרואים באיזה חלק של המפה אתם מסתכלים. תמונות המכ״ם וספריית המפה מגיעות דרך Cloudflare, והעמוד עצמו דרך GitHub Pages. כמו בכל אתר, כל אחד מהם רואה את כתובת ה-IP שלכם.",
      "<b>קרדיטים.</b> מכ״ם: השירות המטאורולוגי הישראלי. נתוני מפה וכתובות: © תורמי OpenStreetMap; חיפוש כתובות: Photon (Komoot); ספריית המפה: Leaflet; גופן: Rubik.",
    ],
    foot: 'נתוני מכ״ם: השירות המטאורולוגי הישראלי. הערכה בלבד: היא יכולה לטעות. לא להחלטות בטיחות; לתחזיות ואזהרות רשמיות ראו <a href="https://ims.gov.il" rel="noopener" target="_blank">ims.gov.il</a>.',
  },
};
const L_ = () => STR[cfg.lang];
function t(key, ...a) {
  const v = L_()[key] ?? STR.en[key];
  return typeof v === "function" ? v(...a) : v;
}
function applyLang() {             // the fixed words of the page; everything else is written by render()
  const he = cfg.lang === "he", root = document.documentElement;
  root.lang = cfg.lang; root.dir = he ? "rtl" : "ltr"; document.title = t("app_name");
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll("[data-t-aria]")) el.setAttribute("aria-label", t(el.dataset.tAria));
  for (const el of document.querySelectorAll("[data-t-ph]")) el.placeholder = t(el.dataset.tPh);
  for (const el of document.querySelectorAll("[data-t-title]")) el.title = t(el.dataset.tTitle);
  $("aboutlist").innerHTML = t("about").map((li) => `<li>${li}</li>`).join("");
  $("foot").innerHTML = t("foot");
  $("lang").textContent = t("other_lang"); $("lang").lang = he ? "en" : "he";
  $("sheetback").textContent = he ? "→" : "←";
  $("play").setAttribute("aria-label", t(P.playing ? "pause" : "play"));
}

const ui = { here: null, editing: false };
const KIND_IC = { home: "🏠", work: "💼", other: "⭐" };
const KIND_ORDER = { home: 0, work: 1, other: 2 };
const DEF_NAMES = { home: ["Home", "בית"], work: ["Work", "עבודה"] };    // a place still called this follows the language
const ALL_DEF = Object.values(DEF_NAMES).flat();
const defName = (kind) => DEF_NAMES[kind] ? t("def_" + kind) : "";
const isDefName = (p) => !!DEF_NAMES[p.kind]?.some((n) => n.toLowerCase() === String(p.name).trim().toLowerCase());
const shown = (p) => isDefName(p) ? defName(p.kind) : p.name;
const places = () => cfg.places.slice().sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
const placeById = (id) => cfg.places.find((p) => p.id === id) || null;
const sel = () => cfg.where === "here" ? null : placeById(cfg.where);
if (cfg.where === "here" || !sel()) cfg.where = places()[0]?.id || null;   // "my location" is asked for again each visit
function point() {
  if (cfg.where === "here") return ui.here;
  const p = sel();
  return p ? { lat: p.lat, lon: p.lon } : null;
}
function placeName(id = cfg.where) {     // the place inside a sentence: "home", "Gym", "your location"
  if (id === "here") return t("your_location");
  const p = placeById(id);
  return !p ? "" : cfg.lang === "en" && isDefName(p) ? p.kind : shown(p);
}
function setWhere(id) { cfg.where = id; persist(); }
const limit = () => cfg.drizzle_ok ? cfg.dry_max : 0;

function toast(msg, undo) {        // undo: a function → an Undo button for a few seconds
  const el = $("toast"), b = $("toastbtn");
  $("toastmsg").textContent = msg; el.hidden = false; b.hidden = !undo;
  b.onclick = undo ? () => { el.hidden = true; undo(); } : null;
  clearTimeout(toast.h); toast.h = setTimeout(() => el.hidden = true, undo ? 7000 : 3500);
}

// ── the radar: frames from the feed, decoded to rain classes; motion; per-point series
// A frame is kept as one byte per pixel: 0 = dry, i + 1 = class i of the colour bar (VALS gives its mm/h).
const R = { frames: new Map(), bar: "", cols: [], VALS: new Float32Array(1), LOG: new Float32Array(1), lut: new Map(),
  pairs: new Map(), model: null, error: false };
let canvas = null;

function setColorbar(bar) {
  bar = (Array.isArray(bar) ? bar : []).filter((b) => /^#[0-9a-f]{6}$/i.test(b?.[0]) && Number.isFinite(+b[1])).map(([c, v]) => [c, +v]);
  const key = JSON.stringify(bar);
  if (key === R.bar) return;
  R.bar = key;
  R.cols = bar.map(([c]) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  R.VALS = Float32Array.from([0, ...bar.map(([, v]) => v)]);
  R.LOG = R.VALS.map((v) => Math.log1p(v));
  R.lut.clear(); R.pairs.clear();
  for (const f of R.frames.values()) f.idx = null;      // decoded with the old bar: decode again
  renderLegend(bar);
}
function renderLegend(bar) {       // the colour bar under the map: every class, a number under some of them
  $("rl").hidden = !bar.length;
  const every = Math.ceil(bar.length / 6);
  $("rlbar").replaceChildren(...bar.map(([c]) => { const i = document.createElement("i"); i.style.background = c; return i; }));
  $("rlticks").replaceChildren(...bar.map(([, v], i) => {
    const s = document.createElement("span");
    s.textContent = i % every === 0 || (i === bar.length - 1 && i % every >= every / 2) ? String(v) : "";
    return s;
  }));
}
async function decode(blob) {
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const size = bmp.width;
  canvas = canvas || document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.clearRect(0, 0, size, size); ctx.drawImage(bmp, 0, 0); bmp.close?.();
  const px = new Uint32Array(ctx.getImageData(0, 0, size, size).data.buffer);   // little-endian: 0xAABBGGRR
  const idx = new Uint8Array(size * size);
  for (let i = 0; i < px.length; i++) {
    const v = px[i];
    if (v >>> 24 < 128) continue;
    const rgb = v & 0xffffff;
    let k = R.lut.get(rgb);
    if (k === undefined) {                                // nearest colour-bar class
      const r = v & 255, g = (v >> 8) & 255, b = (v >> 16) & 255;
      let best = Infinity;
      R.cols.forEach(([cr, cg, cb], j) => { const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2; if (d < best) { best = d; k = j + 1; } });
      R.lut.set(rgb, k);
    }
    idx[i] = k;
  }
  return { idx, size };
}

async function refresh() {         // pull the listing, fetch and decode the frames we don't have, drop the old ones
  const r = await fetch(`${FEED}/latest.json`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`radar feed: HTTP ${r.status}`);
  const d = await r.json();
  setColorbar(d.colorbar);
  const ids = (d.frames || []).map((f) => String(f.id)).filter((id) => /^\d{12}$/.test(id));
  const want = new Set(ids);
  for (const [id, f] of R.frames) if (!want.has(id)) { URL.revokeObjectURL(f.url); R.frames.delete(id); }
  for (const key of R.pairs.keys()) if (!key.split(">").every((id) => want.has(id))) R.pairs.delete(key);
  await Promise.all(ids.map(async (id) => {
    let f = R.frames.get(id);
    try {
      if (!f) {
        const fr = await fetch(`${FEED}/frame/${id}.png`);
        if (!fr.ok) return;
        const blob = await fr.blob();
        f = { id, t: idToMs(id), blob, url: URL.createObjectURL(blob) };
        R.frames.set(id, f);
      }
      if (!f.idx) Object.assign(f, await decode(f.blob));
    } catch (e) { console.warn("frame", id, e); }
  }));
}

const pause = () => new Promise((ok) => setTimeout(ok, 0));
async function buildModel() {      // latest frame + motion; rebuilt only when the set of frames changes
  const since = Date.now() - (HISTORY + 15) * MIN;
  const arrs = [...R.frames.values()].filter((f) => f.idx && f.t >= since).sort((a, b) => a.t - b.t);
  if (!arrs.length) { R.model = null; return; }
  const last = arrs[arrs.length - 1], sig = arrs.map((f) => f.id).join();
  if (R.model?.sig === sig) return;
  const size = last.size, kpp = kmPerPx(size);
  const [vy, vx, pairs] = await motion(arrs, size, kpp);
  R.model = { sig, t: last.t, last, size, kpp, frames: arrs, vy, vx, pairs,
    kmh: Math.round(Math.hypot(vx, vy) * kpp * 60), toward: Math.round((Math.atan2(vx, -vy) * 180 / Math.PI + 360) % 360) };
}

// Motion: block matching between frames ~15 min apart (2x downsampled, ±RR px) on a window around the image centre;
// the median of the last few pairs. Pixels wet in ≥90% of the recent frames are left out (static ground clutter).
async function motion(arrs, size, kpp, gap = 15, RR = 20, ds = 2, halfKm = 120) {
  if (arrs.length < 4) return [0, 0, 0];
  const c = Math.floor(Math.floor(size / 2) / ds), h = Math.floor(halfKm / kpp / ds);
  const o = c - h - RR, w = 2 * (h + RR);               // the part of the downsampled image the search can touch
  if (o < 0 || o + w > Math.floor(size / ds)) return [0, 0, 0];
  const recent = arrs.slice(-24), wet = new Uint8Array(w * w);
  for (const f of recent) for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) if (f.idx[(o + y) * ds * size + (o + x) * ds]) wet[y * w + x]++;
  const clutter = 0.9 * recent.length - 1e-9;
  const regions = new Map();
  const region = (f) => {
    if (!regions.has(f.id)) {
      const g = new Float32Array(w * w);
      for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) if (wet[y * w + x] < clutter) g[y * w + x] = R.LOG[f.idx[(o + y) * ds * size + (o + x) * ds]];
      regions.set(f.id, g);
    }
    return regions.get(f.id);
  };
  const vs = [];
  for (let j = arrs.length - 1; j > 0 && vs.length < 5; j--) {
    let k = -1;
    for (let i = 0; i < j; i++) if (Math.abs((arrs[j].t - arrs[i].t) / MIN - gap) <= 2) k = i;
    if (k < 0) continue;
    const key = `${arrs[k].id}>${arrs[j].id}`;
    let res = R.pairs.get(key);
    if (res === undefined) { res = match(region(arrs[k]), region(arrs[j]), w, 2 * h, RR); R.pairs.set(key, res); await pause(); }
    if (!res) continue;
    const dt = (arrs[j].t - arrs[k].t) / MIN;
    vs.push([res[0] * ds / dt, res[1] * ds / dt]);
  }
  if (!vs.length) return [0, 0, 0];
  const med = (i) => { const s = vs.map((v) => v[i]).sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  return [med(0), med(1), vs.length];
}
function match(a, b, w, n, RR) {   // the shift (dy, dx) of a that best matches b on the n×n centre window; null = too little rain
  let wa = 0, wb = 0;
  for (let i = 0; i < n; i++) { const r0 = (i + RR) * w + RR; for (let j = 0; j < n; j++) { if (a[r0 + j] > 0) wa++; if (b[r0 + j] > 0) wb++; } }
  if (wa < 150 || wb < 150) return null;
  let best = Infinity, bdy = 0, bdx = 0;
  for (let dy = -RR; dy <= RR; dy++) for (let dx = -RR; dx <= RR; dx++) {
    let sum = 0;
    for (let i = 0; i < n && sum < best; i++) {
      const ra = (i + RR - dy) * w + RR - dx, rb = (i + RR) * w + RR;
      for (let j = 0; j < n; j++) sum += Math.abs(a[ra + j] - b[rb + j]);
    }
    if (sum < best) { best = sum; bdy = dy; bdx = dx; }
  }
  return [bdy, bdx];
}

function sample(idx, size, x, y, r) {   // 95th percentile of the rain classes in a disk of r px around (x, y)
  r = Math.max(r, 1);
  const x0 = Math.max(0, Math.trunc(x - r)), x1 = Math.min(size, Math.trunc(x + r) + 2);
  const y0 = Math.max(0, Math.trunc(y - r)), y1 = Math.min(size, Math.trunc(y + r) + 2);
  if (x0 >= x1 || y0 >= y1) return 0;
  const v = [];
  for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) if ((xx - x) ** 2 + (yy - y) ** 2 <= r * r) v.push(R.VALS[idx[yy * size + xx]]);
  if (!v.length) return 0;
  v.sort((p, q) => p - q);
  const pos = 0.95 * (v.length - 1), lo = Math.floor(pos);
  return lo + 1 < v.length ? v[lo] + (v[lo + 1] - v[lo]) * (pos - lo) : v[lo];
}
function series(lat, lon, radiusKm) {   // observed (last 2 h) + estimate (next 2 h, per minute) at a point, in mm/h
  const m = R.model;
  if (!m) return null;
  const [x, y] = toPx(lat, lon, m.size), r = radiusKm / m.kpp;
  const observed = m.frames.filter((f) => f.t >= m.t - HISTORY * MIN).map((f) => [f.t, sample(f.idx, m.size, x, y, r)]);
  const forecast = [];
  for (let k = 0; k <= HORIZON; k++)     // the latest frame, looked at upstream; the disk grows 1 km per 20 min of lead
    forecast.push([m.t + k * MIN, sample(m.last.idx, m.size, x - m.vx * k, y - m.vy * k, r + k / 20 / m.kpp)]);
  return { t0: m.t, observed, forecast };
}
function findSlot(s, start, walk, dryMax, latestStart) {   // first stretch of `walk` minutes at or under dryMax
  const fc = s.forecast.filter(([ft]) => ft >= start - MIN);
  for (let i = 0; i + walk <= fc.length; i++) {
    const ft = fc[i][0];
    if (latestStart && ft > latestStart) return null;
    let ok = true, peak = 0;
    for (let j = i; j < i + walk; j++) { if (fc[j][1] > dryMax) { ok = false; break; } peak = Math.max(peak, fc[j][1]); }
    if (!ok) continue;
    let j = i + walk;
    while (j < fc.length && fc[j][1] <= dryMax) j++;
    const lead = Math.max(0, Math.round((ft - s.t0) / MIN)), st = Math.max(ft, start);
    return { start: st, end: st + walk * MIN, dry_until: j < fc.length ? fc[j][0] : null, through: fc[fc.length - 1][0], lead_min: lead,
      confidence: confidence(lead + Math.floor(walk / 2)), peak, label: range(st, st + walk * MIN) };
  }
  return null;
}

// ── state for the page: recomputed every minute and on every change; the radar itself changes every 5 min
let S = { radar: null };
function compute() {
  const m = R.model, p = point(), now = Date.now();
  S = { radar: m && { t: m.t, age: Math.round((now - m.t) / MIN), kmh: m.kmh, toward: m.toward, pairs: m.pairs },
    stale: !!m && (now - m.t) / MIN > STALE_MIN };
  if (!m || !p) return;
  const s = series(p.lat, p.lon, cfg.radius);
  S.observed = s.observed; S.forecast = s.forecast;
  const cur = s.forecast.find(([ft]) => ft >= now - MIN);
  S.now_mmh = cur ? Math.round(cur[1] * 10) / 10 : null;
  S.slot = findSlot(s, now, cfg.walk, limit(), now + cfg.span * MIN);
}
function update() { compute(); render(); }

function describe(mm) {
  if (mm == null) return ["❔", t("now_none")];
  if (mm <= 0) return ["🌤️", t("now_dry")];
  if (mm <= 1) return ["🌦️", t("now_drizzle")];
  if (mm <= 4) return ["🌧️", t("now_rain", mm)];
  return ["⛈️", t("now_heavy", mm)];
}
// what a slot holds besides dry minutes ("" = fully dry); "dry" is only ever said of a fully dry slot
const wetNote = (s) => !s?.peak ? "" : t(s.peak <= 0.7 ? "wet_drizzle" : "wet_rain");
const conf = (s) => L_().conf[s.confidence] || "";

function render() {
  const r = S.radar, line = $("radarline");
  line.className = "sub" + (S.stale || R.error ? " err" : "");
  line.textContent = !r ? (R.error ? t("feed_down") : t("loading")) :
    t("radar_line", hm(r.t), r.age) + (r.kmh >= 3 && r.pairs ? t("moving", L_().dirs[Math.round(r.toward / 45) % 8], r.kmh) : "") +
    (S.stale ? t("late") : "") + (R.error ? ` · ${t("feed_down")}` : "");
  renderPlaces();
  $("walk").textContent = t("min", cfg.walk);
  for (const b of $("span").children) b.setAttribute("aria-pressed", String(+b.dataset.v === cfg.span));
  const dz = cfg.drizzle_ok, lv = cfg.dry_max, lvName = L_().levels[lv];
  $("drizzle").checked = dz; $("lvlrow").hidden = !dz;
  for (const b of $("lvl").children) b.setAttribute("aria-pressed", String(+b.dataset.v === lv));
  $("lvlnote").textContent = (dz ? t("lvl_on", lv, lvName) : t("lvl_off")) + (cfg.watch?.active ? t("lvl_watch") : "");
  $("limitlbl").textContent = dz ? t("limit_lbl", lv) : "";
  $("drizzlesum").textContent = dz ? t("drizzle_on", lv, lvName) : t("drizzle_off");
  $("radius").value = cfg.radius; $("radiusv").textContent = `${cfg.radius} ${t("km")}`;
  $("editpin").hidden = !sel() && !ui.editing;
  $("editpin").textContent = ui.editing ? t("pin_cancel") : t("pin_move", placeName());

  const p = point();
  const ready = !!(p && S.forecast);
  $("chartcard").hidden = !p;         // no place yet: only the question and the map are shown
  $("chartempty").hidden = ready;
  $("chartempty").textContent = R.error ? t("feed_unreachable") : t("reading");
  if (p) setHTML($("charttitle"), t("chart_title", esc(placeName())));
  if (!p) {                           // nothing is preset: the visitor chooses where to look
    $("nowic").textContent = "📍"; $("nowbig").textContent = t("first_big");
    setHTML($("nowsub"), `${esc(t("first_sub"))}
      <div class="firstrun"><button class="btn pri" data-first="here">${esc(t("first_here"))}</button>
      <button class="btn" data-first="search">${esc(t("first_search"))}</button><button class="btn" data-first="map">${esc(t("first_map"))}</button></div>`);
  } else if (!S.forecast) {
    $("nowic").textContent = R.error ? "⚠️" : "⏳"; $("nowbig").textContent = R.error ? t("radar_down") : t("reading");
    setHTML($("nowsub"), R.error ? esc(t("radar_down_sub")) : "");
    setHTML($("slotline"), ""); chart();
  } else {
    const [ic, txt] = describe(S.now_mmh);
    $("nowic").textContent = ic; $("nowbig").textContent = txt;
    const s = S.slot, note = wetNote(s);
    setHTML($("nowsub"), esc(S.stale ? t("stale") :
      !s ? t("no_window", cfg.walk, cfg.span) :
      mins(s.start) <= 2 ? t("good_to_go", t("dry_span", !!note, s.dry_until, s.through)) + (note ? ` · ${note}` : "") :
      t("next_slot", !!note, mins(s.start))));
    setHTML($("slotline"), s ? `${esc(t("slot_word", !!note))} <b>${esc(s.label)}</b>` + esc((note ? ` · ${note}` : "") + ` · ${conf(s)}` +
      (s.dry_until ? ` · ${t("rain_again", s.dry_until)}` : "")) : esc(t("no_slot_line", cfg.walk, cfg.span)));
    chart();
  }
  renderWatch(); renderMap();
}
$("nowsub").onclick = (e) => {
  const v = e.target.closest("[data-first]")?.dataset.first;
  if (v === "here") useHere();
  if (v === "search") openSheet("search", { kind: "home" });
  if (v === "map") { sh.draft = { kind: "home" }; pickOnMap("new"); }
};

// ── watching: runs in this page (every minute, on each new look at the radar); nothing is sent anywhere
//   - the first clear window of the walk's length that starts before the watch ends → one notification;
//   - after that only when it changes: gone for 2 radar frames in a row, or moved by 10+ minutes either way;
//     during the walk, one heads-up if rain is now due before it ends;
//   - it ends at its end time (a notification if nothing was found), when the notified walk is over, or on Done.
const SHIFT_MIN = 10, bare = (s) => s.replace(/^\S+ /, "");
async function notify(w, title, body) {
  w.events = (w.events || []).concat({ at: Date.now(), title, body }).slice(-20);
  toast(`${title}: ${body}`);
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opt = { body, tag: "rain-watch", renotify: true, lang: cfg.lang, dir: "auto", icon: "icons/icon-192.png" };
    reg ? await reg.showNotification(title, opt) : new Notification(title, opt);
  } catch (e) { console.warn("notification", e); }
}
function slotText(s, now) {        // notification title + body. "Dry" only when the slot is fully dry
  const note = bare(wetNote(s));
  if (s.start <= now + 2 * MIN)
    return [t("n_go"), t("dry_span", !!note, s.dry_until, s.through) + (note ? ` · ${note}` : "") + ` (${conf(s)})`];
  return [t("n_slot", !!note, s.label), t("in_min", Math.round((s.start - now) / MIN)) + (note ? ` · ${note}` : "") +
    ` · ${conf(s)}` + (s.dry_until ? ` · ${t("rain_again", s.dry_until)}` : "")];
}
const setSt = (w, code, label) => { w.st = code; w.st_label = label || null; };
function evaluate(w, now) {        // advance the watch; false = it has ended
  const m = R.model;
  if (!m || (now - m.t) / MIN > STALE_MIN) {
    setSt(w, "late");
    if (now >= w.until) { notify(w, t("n_stopped"), t("n_stopped_late")); return false; }
    return true;
  }
  const s = series(w.lat, w.lon, w.radius), notified = w.slot ? w.slot.start : null;
  if (notified && notified <= now) {                     // the notified walk is under way or over
    if (now >= w.slot.end) { setSt(w, "walk_over"); return false; }
    const rain = s.forecast.find(([ft, v]) => ft >= now && ft < w.slot.end && v > w.dry_max);
    if (rain && !w.warned) { w.warned = true; notify(w, t("n_headsup"), t("n_headsup_body", rain[0])); }
    setSt(w, "walk", w.slot.label);
    return true;
  }
  const found = findSlot(s, now, w.walk, w.dry_max, w.until);
  if (found && !notified) { w.slot = found; w.miss = 0; notify(w, ...slotText(found, now)); }
  else if (notified && !found) {
    if (w.miss_frame !== m.t) { w.miss_frame = m.t; w.miss = (w.miss || 0) + 1; }
    if (w.miss >= 2) { w.slot = null; w.miss = 0; notify(w, t("n_cancelled"), t("n_cancelled_body", w.until)); }
  } else if (found && notified) {
    w.miss = 0;
    if (Math.abs(found.start - notified) >= SHIFT_MIN * MIN) {
      const later = found.start > notified, [title, body] = slotText(found, now);
      w.slot = found;
      notify(w, t(later ? "n_later" : "n_earlier") + bare(title), body);
    }
  }
  if (now >= w.until) {
    if (!w.slot) notify(w, t("n_none"), t("n_none_body", w.walk, w.until));
    setSt(w, "time_over");
    return false;
  }
  w.slot ? setSt(w, "slot", w.slot.label) : setSt(w, "looking");
  return true;
}
function watchTick() {
  const w = cfg.watch;
  if (!w?.active) return;
  const now = Date.now();
  if (!evaluate(w, now)) { w.active = false; w.ended = now; }
  persist();
}
function renderWatch() {
  const w = cfg.watch, box = $("watch"), on = !!w?.active, has = !!point();
  $("go").hidden = $("controls").hidden = on || !has;
  $("go").disabled = !has || !S.forecast;
  if (!w || !(on || w.ended > Date.now() - 60 * MIN)) { box.hidden = true; return; }
  box.hidden = false;
  $("done").hidden = !on;
  $("wtitle").textContent = on ? t("w_until", w.until) : t("w_ended");
  const note = wetNote(w.slot);
  $("wst").textContent = w.slot ? `✅ ${t("slot_word", !!note)} ${w.slot.label}${note ? " · " + note : ""}` : on ? t("w_looking") : t("w_nothing");
  const st = L_().st[w.st || "starting"], place = w.place || (w.place_name && w.place_name !== "your location" ? w.place_name : t("your_location"));
  $("wsub").textContent = `${place} · ${t("w_walk", w.walk)} · ${typeof st === "function" ? st(w.st_label) : st || ""}` + (w.slot ? ` · ${conf(w.slot)}` : "");
  setHTML($("wevents"), (w.events || []).slice().reverse().map((e) => `<li><time>${hm(e.at)}</time><b>${esc(e.title)}</b> ${esc(e.body)}</li>`).join(""));
  const perm = "Notification" in window ? Notification.permission : "unsupported";
  $("wnote").textContent = !on ? "" : t(perm === "granted" ? "w_notif_on" : "w_notif_off") + t("w_keep_open");
}
$("go").onclick = async () => {
  const p = point(); if (!p) return;
  if ("Notification" in window && Notification.permission === "default") { try { await Notification.requestPermission(); } catch {} }
  try { await navigator.serviceWorker?.register("sw.js"); } catch (e) { console.warn("service worker", e); }
  const now = Date.now();
  cfg.watch = { ...p, radius: cfg.radius, walk: cfg.walk, dry_max: limit(), place: cfg.where === "here" ? null : shown(sel()),
    started: now, until: now + cfg.span * MIN, active: true, events: [] };
  watchTick(); update();
  if (cfg.watch.active && !cfg.watch.events.length) toast(t("t_watching", cfg.span));
};
$("done").onclick = () => {
  const w = cfg.watch;
  if (w?.active) { w.active = false; w.ended = Date.now(); setSt(w, "done"); persist(); }
  toast(t("t_stopped")); update();
};

function renderPlaces() {
  const chip = (id, label) => `<button class="chip" data-v="${esc(id)}" aria-pressed="${cfg.where === id}" dir="auto">${esc(label)}</button>`;
  setHTML($("where"), places().map((p) => chip(p.id, `${KIND_IC[p.kind] || "⭐"} ${shown(p)}`)).join("") + chip("here", t("my_location")) +
    `<button class="chip ghost" data-act="add" aria-label="${esc(t("add_place"))}">${esc(t("add"))}</button>` +
    (cfg.places.length ? `<button class="chip ghost" data-act="edit" aria-label="${esc(t("edit_places"))}">✎</button>` : ""));
}

// The timeline is drawn at the width it is shown at (so the labels keep their shape); a gutter at the end holds the
// mm/h scale. Time always runs left to right, in Hebrew too.
function chart() {
  const svg = $("chart"), Wd = Math.max(260, Math.round(svg.clientWidth || 600)), H = 140, top = 12, bot = 20, gut = 38, now = Date.now();
  const PW = Wd - gut;
  svg.setAttribute("viewBox", `0 0 ${Wd} ${H}`);
  const obs = (S.observed || []).filter(([ft]) => ft >= now - 60 * MIN), fc = (S.forecast || []).filter(([ft]) => ft >= now - 2 * MIN);
  const t0 = now - 60 * MIN, t1 = now + 120 * MIN;
  const x = (ms) => (ms - t0) / (t1 - t0) * PW;
  const y = (mm) => H - bot - Math.min(1, Math.log1p(mm) / Math.log1p(30)) * (H - bot - top);
  const css = getComputedStyle(document.documentElement), col = (v) => css.getPropertyValue(v).trim();
  let g = "";
  for (const mm of [1, 5, 20]) {      // the scale: light, steady and heavy rain
    g += `<line x1="0" x2="${PW}" y1="${y(mm)}" y2="${y(mm)}" stroke="${col("--line")}" stroke-width="1"/>`;
    g += `<text x="${Wd - 2}" y="${y(mm) + 4}" font-size="11" fill="${col("--muted")}" text-anchor="end">${mm}</text>`;
  }
  g += `<text x="${Wd - 2}" y="9" font-size="10" fill="${col("--muted")}" text-anchor="end">${esc(t("mmh"))}</text>`;
  if (S.slot && S.forecast) g += `<rect x="${x(S.slot.start)}" y="${top}" width="${x(S.slot.end) - x(S.slot.start)}" height="${H - bot - top}" fill="${col("--dry-soft")}" stroke="${col("--dry")}" rx="4"/>`;
  const bar = (ms, mm, w, c, o) => mm > 0 ? `<rect x="${x(ms)}" y="${y(mm)}" width="${w}" height="${H - bot - y(mm)}" fill="${c}" opacity="${o}"/>` : "";
  for (const [ft, mm] of obs) g += bar(ft, mm, 5 * PW / 180 - 1, col("--muted"), .75);
  for (const [ft, mm] of fc) g += bar(ft, mm, PW / 180 + .4, col("--rain"), 1);
  if (cfg.drizzle_ok) g += `<line x1="0" x2="${PW}" y1="${y(cfg.dry_max)}" y2="${y(cfg.dry_max)}" stroke="${col("--muted")}" stroke-dasharray="4 4" stroke-width="1"/>`;
  g += `<line x1="${x(now)}" x2="${x(now)}" y1="0" y2="${H - bot}" stroke="${col("--fg")}" stroke-width="1.5"/>`;
  g += `<line x1="0" x2="${PW}" y1="${H - bot}" y2="${H - bot}" stroke="${col("--line-strong")}"/>`;
  const every = PW < 330 ? 60 : 30;   // a narrow phone gets a label an hour, so they never touch
  for (let m = -60; m <= 120; m += every)
    g += `<text x="${(m + 60) / 180 * PW}" y="${H - 5}" font-size="11" fill="${col("--muted")}" text-anchor="${m === -60 ? "start" : m === 120 ? "end" : "middle"}">${m === 0 ? esc(t("now")) : hmRaw(now + m * MIN)}</text>`;
  svg.innerHTML = g;
}
let chartW = 0;
addEventListener("resize", () => {   // a new width: draw again
  const w = $("chart").clientWidth;
  if (w && w !== chartW) { chartW = w; chart(); }
});

// ── map: pin + radius, and the radar animation
let map, marker, circle, framesShown = "";
function renderMap() {
  if (!window.L) return;
  if (!map) {
    map = L.map("map", { zoomControl: true, attributionControl: true }).setView([31.6, 35.0], 7);   // the whole country: no preset spot
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 16, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · radar: IMS' }).addTo(map);
    map.on("click", (e) => { if (ui.editing) mapTap(e.latlng.lat, e.latlng.lng); });
  }
  const p = point();
  if (p) {
    const ll = [p.lat, p.lon];
    if (!marker) { marker = L.marker(ll).addTo(map); circle = L.circle(ll, { radius: cfg.radius * 1000, color: "#0e7490", weight: 2, fillOpacity: .08 }).addTo(map); map.setView(ll, 10); }
    marker.setLatLng(ll); circle.setLatLng(ll); circle.setRadius(cfg.radius * 1000);
  } else if (marker) { map.removeLayer(marker); map.removeLayer(circle); marker = circle = null; }
  const sig = R.model?.sig || "";
  if (sig !== framesShown) { framesShown = sig; syncFrames(); } else { refreshNow(); if (P.i >= 0) show(P.i); }
}

// real frames of the last 2 h (one overlay each, switched by opacity) + estimated frames: the latest one shifted along
// the motion (drawn here, not by IMS)
const FC_STEPS = [10, 20, 30, 45, 60];
const P = { items: [], i: -1, playing: true, timer: null, past: new Map(), fc: [], motion: null, last: null, latest: 0 };
function syncFrames() {
  const m = R.model, want = new Map((m?.frames || []).filter((f) => f.t >= m.t - HISTORY * MIN).map((f) => [f.id, f]));
  for (const [id, it] of P.past) if (!want.has(id)) { map.removeLayer(it.layer); P.past.delete(id); }
  for (const [id, f] of want) if (!P.past.has(id)) P.past.set(id, { t: f.t, url: f.url, layer: L.imageOverlay(f.url, BOUNDS, { opacity: 0 }).addTo(map) });
  const past = [...P.past.values()].sort((a, b) => a.t - b.t);
  for (const it of P.fc) map.removeLayer(it.layer);
  P.fc = [];
  const last = past[past.length - 1];
  P.last = last;
  P.motion = m && m.pairs ? { dlat: -m.vy * (N - S_) / m.size, dlon: m.vx * (E - W) / m.size } : null;
  if (last && P.motion) {
    const age = Math.max(1, Math.round((Date.now() - last.t) / MIN));
    for (const k of [age, ...FC_STEPS.filter((k) => k > age + 2)])
      P.fc.push({ t: last.t + k * MIN, fc: k, now: k === age, layer: L.imageOverlay(last.url, shifted(k), { opacity: 0 }).addTo(map) });
  }
  const wasLatest = P.i < 0 || P.i === P.latest;
  P.items = past.concat($("fcast").checked ? P.fc : P.fc.filter((x) => x.now));
  P.latest = past.length - 1;
  $("scrub").max = Math.max(0, P.items.length - 1);
  show(wasLatest ? P.latest : Math.min(P.i, P.items.length - 1));
  if (P.playing) schedule();
}
function shifted(k) {              // the radar image's bounds after k minutes along the motion
  const dy = P.motion.dlat * k, dx = P.motion.dlon * k;
  return [[N + dy, E + dx], [S_ + dy, W + dx]];
}
function refreshNow() {            // keep the "now" frame at the current minute (real frames only change every 5 min)
  const it = P.fc.find((x) => x.now);
  if (!it || !P.last) return;
  const k = Math.max(1, Math.round((Date.now() - P.last.t) / MIN));
  if (k === it.fc) return;
  it.fc = k; it.t = P.last.t + k * MIN;
  it.layer.setBounds(L.latLngBounds(shifted(k)));
}
function show(i) {
  if (!P.items.length) { $("ftime").textContent = t("f_none"); return; }
  for (const it of [...P.past.values(), ...P.fc]) it.layer.setOpacity(0);
  P.i = i;
  const it = P.items[i];
  it.layer.setOpacity(it.fc ? .55 : .75);
  $("scrub").value = i;
  const ago = Math.round((Date.now() - it.t) / MIN), el = $("ftime");
  el.className = "ft" + (it.fc ? " fc" : "");
  el.innerHTML = `${hmRaw(it.t)} <small>${esc(it.now ? t("f_now") : it.fc ? t("f_est", -ago) : i === P.latest ? t("f_latest", ago) : `−${ago}′`)}</small>`;
}
function schedule() {
  clearTimeout(P.timer);
  if (!P.playing || !P.items.length) return;
  const end = P.i >= P.items.length - 1;
  P.timer = setTimeout(() => { show(end ? 0 : P.i + 1); schedule(); }, end ? 1800 : P.i === P.latest ? 1200 : P.items[P.i].fc ? 700 : 400);
}
function setPlaying(on) {
  P.playing = on; $("play").textContent = on ? "⏸" : "▶"; $("play").setAttribute("aria-label", t(on ? "pause" : "play"));
  on ? schedule() : clearTimeout(P.timer);
}
$("play").onclick = () => setPlaying(!P.playing);
$("last").onclick = () => { setPlaying(false); if (P.items.length) show(P.latest); };
$("nowbtn").onclick = () => {      // Now = the latest frame moved to this minute (needs motion; else the latest frame)
  setPlaying(false); refreshNow();
  const i = P.items.findIndex((x) => x.now);
  if (i >= 0) show(i); else if (P.items.length) { show(P.latest); toast(t("t_no_motion")); }
};
$("scrub").oninput = (e) => { setPlaying(false); show(+e.target.value); };
$("fcast").onchange = () => {
  P.items = [...P.past.values()].sort((a, b) => a.t - b.t).concat($("fcast").checked ? P.fc : P.fc.filter((x) => x.now));
  $("scrub").max = Math.max(0, P.items.length - 1); show(Math.min(Math.max(P.i, 0), P.items.length - 1)); schedule();
};

// ── address search (Photon: OpenStreetMap data, no key; called straight from this browser).
// Only the typed text goes out, with the area rounded to 0.1° (about 10 km) so nearby results come first.
// The device's location and map taps are never sent: a spot chosen that way is saved by its coordinates alone.
const PHOTON = "https://photon.komoot.io";
const km = (a, b) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r; return Math.hypot(x, y) * 6371; };
async function geoSearch(q, near) {
  const u = new URLSearchParams({ q: q.slice(0, 120), limit: 8, bbox: `${ISRAEL.w},${ISRAEL.s},${ISRAEL.e},${ISRAEL.n}` });
  if (near) { u.set("lat", near.lat.toFixed(1)); u.set("lon", near.lon.toFixed(1)); }
  const r = await fetch(`${PHOTON}/api/?${u}`, { referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(t("search_down"));
  const out = [], seen = new Set();
  for (const f of (await r.json()).features || []) {
    const pr = f.properties || {}, [lon, lat] = f.geometry?.coordinates || [];
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const street = [pr.street, pr.housenumber].filter(Boolean).join(" ");
    const main = pr.name || street || pr.city || "";
    const secondary = [pr.name ? street : "", pr.city || pr.county].filter((x) => x && x !== main).join(", ");
    if (!main || seen.has(main + "|" + secondary) || !inIsrael(lat, lon)) continue;
    seen.add(main + "|" + secondary);
    out.push({ main, secondary, lat, lon, address: [main, secondary].filter(Boolean).join(", "), km: near ? Math.round(km(near, { lat, lon }) * 10) / 10 : null });
  }
  return out;
}

// ── places: all local. A change applies at once; deleting offers Undo.
const newId = () => "p" + Math.random().toString(36).slice(2, 10);
function savePlace(d) {            // home and work are one each (saving a new home replaces the old one)
  const kind = KIND_IC[d.kind] ? d.kind : "other";
  const old = d.id ? placeById(d.id) : null;
  const id = kind !== "other" ? kind : old && old.kind === "other" ? old.id : newId();
  const p = { id, name: String(d.name).trim().slice(0, 30), kind, lat: +(+d.lat).toFixed(5), lon: +(+d.lon).toFixed(5), address: String(d.address || "").slice(0, 200) };
  cfg.places = cfg.places.filter((x) => x.id !== id && x.id !== d.id).concat(p);
  persist();
  return p;
}
function deletePlace(id) {
  const p = placeById(id); if (!p) return;
  const before = cfg.places.slice(), was = cfg.where;
  cfg.places = cfg.places.filter((x) => x.id !== id);
  if (cfg.where === id) cfg.where = places()[0]?.id || null;
  persist();
  if (sh.view === "list") renderList();
  update();
  toast(t("t_deleted", shown(p)), () => { cfg.places = before; cfg.where = was; persist(); if (sh.view === "list") renderList(); update(); });
}

function locate(ok) {
  if (!navigator.geolocation) return toast(t("t_no_geo"));
  toast(t("t_locating"));
  navigator.geolocation.getCurrentPosition((pos) => {
    const { latitude: lat, longitude: lon } = pos.coords;
    inIsrael(lat, lon) ? ok(lat, lon) : toast(t("t_outside"));
  }, (err) => toast(t("t_geo_fail", err.message)), { enableHighAccuracy: true, timeout: 15000, maximumAge: 120000 });
}
function useHere() {
  locate((lat, lon) => { ui.here = { lat, lon }; setWhere("here"); update(); map?.setView([lat, lon], 11); });
}
$("where").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.act === "add") return openSheet("search", { kind: cfg.places.some((p) => p.kind === "home") ? "other" : "home" });
  if (b.dataset.act === "edit") return openSheet("list");
  const v = b.dataset.v; if (!v) return;
  ui.editing = false;
  if (v === "here") return useHere();
  setWhere(v); update();
  const p = point();
  if (p && map) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 10));
};

// map taps: "pin" = move the selected place's pin; "new" = choose a new place's spot for the sheet
function mapTap(lat, lon) {
  if (!inIsrael(lat, lon)) return toast(t("t_inside"));
  const mode = ui.editing; ui.editing = false;
  if (mode === "new") { render(); return openSheet("details", { ...sh.draft, lat, lon, address: "", src: "map", name: sh.draft.name || defName(sh.draft.kind) }); }
  const p = sel(); if (!p) return render();
  const before = { ...p };
  savePlace({ ...p, lat, lon, address: "" });      // the old address no longer describes the spot
  update();
  toast(t("t_pin_moved", placeName()), () => { savePlace(before); update(); });
}
function pickOnMap(mode) {
  ui.editing = mode; render();
  toast(mode === "new" ? t("t_tap_new") : t("t_tap_pin", placeName()));
  $("map").scrollIntoView({ behavior: "smooth", block: "center" });
}
$("editpin").onclick = () => { if (ui.editing) { ui.editing = false; render(); } else pickOnMap("pin"); };

// ── the places sheet: a dialog. While it is open the page behind it can't be reached (inert), and closing it puts
// the keyboard back where it was.
const sh = { view: null, from: null, draft: {}, results: [], seq: 0, timer: null, hi: -1, opener: null };
function openSheet(view, draft) {
  if (draft) sh.draft = { ...draft };
  if (view === "search") { $("q").value = ""; sh.results = []; renderResults(); }
  if (!sh.view) sh.opener = document.activeElement;
  sh.from = sh.view; sh.view = view;
  $("scrim").hidden = $("sheet").hidden = false; document.body.style.overflow = "hidden"; $("wrap").inert = true;
  for (const v of ["list", "search", "details"]) $("v-" + v).hidden = v !== view;
  $("sheetback").hidden = view === "list" || (view === "search" && sh.from !== "list" && sh.from !== "details");
  const d = sh.draft;
  $("sheettitle").textContent = view === "list" ? t("s_list") : view === "search" ?
    (d.id ? t("s_change", d.name) : d.kind === "home" ? t("s_add_home") : d.kind === "work" ? t("s_add_work") : t("s_add")) :
    d.id ? t("s_edit") : t("s_save");
  if (view === "list") { renderList(); $("addplace").focus(); }
  if (view === "search") setTimeout(() => $("q").focus(), 60);
  if (view === "details") { renderDetails(); if (d.id || d.kind !== "other") $("dsave").focus(); }
}
function closeSheet() {
  $("scrim").hidden = $("sheet").hidden = true; document.body.style.overflow = ""; $("wrap").inert = false; sh.view = null;
  clearTimeout(sh.timer); sh.seq++;
  const o = sh.opener; sh.opener = null;
  (o && document.contains(o) ? o : $("where").querySelector('[aria-pressed="true"]') || $("where").querySelector("button"))?.focus({ preventScroll: true });
}
$("sheetclose").onclick = $("scrim").onclick = closeSheet;
$("sheetback").onclick = () => {
  if (sh.view === "details") return openSheet(sh.draft.id ? "list" : "search");
  openSheet(sh.view === "search" && sh.draft.lat != null ? "details" : "list");
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sh.view) closeSheet(); });

function renderList() {
  $("plist").innerHTML = cfg.places.length ? places().map((p) => `<li class="pline">
      <button class="prow" data-edit="${esc(p.id)}"><span class="pic">${KIND_IC[p.kind] || "⭐"}</span>
        <span><b dir="auto">${esc(shown(p))}</b><small dir="auto">${esc(p.address || `${(+p.lat).toFixed(4)}, ${(+p.lon).toFixed(4)}`)}</small></span></button>
      <button class="iconbtn" data-del="${esc(p.id)}" aria-label="${esc(t("del_aria", shown(p)))}">🗑</button></li>`).join("")
    : `<li class="empty">${esc(t("no_places"))}</li>`;
}
$("plist").onclick = (e) => {
  const ed = e.target.closest("[data-edit]"), del = e.target.closest("[data-del]");
  if (ed) { const p = placeById(ed.dataset.edit); openSheet("details", { ...p, name: shown(p) }); }
  if (del) deletePlace(del.dataset.del);
};
$("addplace").onclick = () => openSheet("search", { kind: cfg.places.some((p) => p.kind === "home") ? "other" : "home" });

$("q").oninput = () => {           // search as you type: debounced, newest answer wins
  const q = $("q").value.trim();
  $("qclear").hidden = !q; $("quick").hidden = q.length >= 2;
  clearTimeout(sh.timer);
  if (q.length < 2) { sh.seq++; sh.results = []; return renderResults(); }
  sh.timer = setTimeout(async () => {
    const seq = ++sh.seq;
    try {
      const res = await geoSearch(q, point() || places()[0] || null);
      if (seq !== sh.seq) return;
      sh.results = res; sh.hi = -1; renderResults(res.length ? "" : t("no_matches"));
    } catch (e) { if (seq === sh.seq) { sh.results = []; renderResults(t("search_down")); } }
  }, 350);
};
$("qclear").onclick = () => { $("q").value = ""; $("q").oninput(); $("q").focus(); };
$("q").onkeydown = (e) => {
  const n = sh.results.length;
  if (e.key === "ArrowDown" && n) { e.preventDefault(); sh.hi = (sh.hi + 1) % n; renderResults(); }
  else if (e.key === "ArrowUp" && n) { e.preventDefault(); sh.hi = (sh.hi - 1 + n) % n; renderResults(); }
  else if (e.key === "Enter" && n) { e.preventDefault(); choose(sh.results[Math.max(0, sh.hi)]); }
};
function renderResults(msg) {
  $("quick").hidden = $("q").value.trim().length >= 2;
  $("results").innerHTML = sh.results.map((r, i) => `<li><button class="prow" role="option" aria-selected="${i === sh.hi}" data-i="${i}">
      <span class="pic">📍</span><span><b dir="auto">${esc(r.main)}</b><small dir="auto">${esc(r.secondary)}</small></span>
      <span class="km">${r.km != null ? `${r.km} ${esc(t("km"))}` : ""}</span></button></li>`).join("") + (msg ? `<li class="empty">${esc(msg)}</li>` : "");
}
$("results").onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) choose(sh.results[+b.dataset.i]); };
function choose(r) {
  const d = sh.draft;
  openSheet("details", { ...d, lat: r.lat, lon: r.lon, address: r.address, src: "search", suggest: r.main, name: d.id ? d.name : d.kind === "other" ? r.main : defName(d.kind) });
}
$("usehere").onclick = () => locate((lat, lon) => {
  const d = sh.draft;
  openSheet("details", { ...d, lat, lon, address: "", src: "here", name: d.id ? d.name : d.kind === "other" ? "" : defName(d.kind) });
});
$("usemap").onclick = () => { const d = sh.draft; closeSheet(); sh.draft = d; pickOnMap("new"); };

function renderDetails() {
  const d = sh.draft;
  $("dpic").textContent = KIND_IC[d.kind] || "📍";
  $("daddr").textContent = d.address || t(d.src === "here" ? "cur_loc" : "pinned");
  $("dcoord").textContent = d.lat != null ? `${(+d.lat).toFixed(5)}, ${(+d.lon).toFixed(5)}` : "";
  $("dname").value = d.name || "";
  $("dname").placeholder = defName(d.kind) || t("name_ph");
  for (const b of $("dkind").children) b.setAttribute("aria-pressed", String(b.dataset.v === d.kind));
  const clash = d.kind !== "other" && cfg.places.find((p) => p.kind === d.kind && p.id !== d.id);
  $("dnote").textContent = clash ? t("replaces", defName(d.kind).toLowerCase(), clash.address || shown(clash)) : "";
  $("ddelete").hidden = !d.id;
  if (!d.id && d.kind === "other") setTimeout(() => { $("dname").focus(); $("dname").select(); }, 60);
}
$("dkind").onclick = (e) => {
  const v = e.target.closest("button")?.dataset.v; if (!v) return;
  const d = sh.draft, name = $("dname").value.trim();
  d.name = !name || ALL_DEF.includes(name) || name === d.suggest ? defName(v) || d.suggest || "" : name;
  d.kind = v; renderDetails();
};
$("dchange").onclick = () => openSheet("search");
$("dsave").onclick = () => {
  const d = sh.draft, name = $("dname").value.trim() || defName(d.kind);
  if (!name) { toast(t("t_need_name")); return $("dname").focus(); }
  const p = savePlace({ ...d, name });
  setWhere(p.id); closeSheet(); update();
  toast(t("t_saved", name));
  map?.setView([p.lat, p.lon], Math.max(map.getZoom(), 11));
};
$("ddelete").onclick = () => { const id = sh.draft.id; openSheet("list"); deletePlace(id); };

// ── controls
const set = (k, v) => { cfg[k] = v; persist(); update(); };
$("wminus").onclick = () => set("walk", Math.max(5, cfg.walk - 5));
$("wplus").onclick = () => set("walk", Math.min(90, cfg.walk + 5));
$("span").onclick = (e) => { const v = e.target.closest("button")?.dataset.v; if (v) set("span", +v); };
$("radius").oninput = (e) => { cfg.radius = +e.target.value; $("radiusv").textContent = `${cfg.radius} ${t("km")}`; circle?.setRadius(cfg.radius * 1000); };
$("radius").onchange = () => set("radius", cfg.radius);
$("drizzle").onchange = (e) => set("drizzle_ok", e.target.checked);
$("lvl").onclick = (e) => { const v = e.target.closest("button")?.dataset.v; if (v) set("dry_max", +v); };
$("lang").onclick = () => { cfg.lang = cfg.lang === "he" ? "en" : "he"; persist(); applyLang(); update(); };

// ── run: read the feed now and every minute while the page is visible
let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try { await refresh(); R.error = false; }
  catch (e) { console.warn(e); R.error = true; }
  try { await buildModel(); } catch (e) { console.warn(e); }
  busy = false;
  watchTick(); update();
}
applyLang();
render();
tick();
setInterval(() => { if (!document.hidden || cfg.watch?.active) tick(); }, MIN);
document.addEventListener("visibilitychange", () => { if (document.hidden) clearTimeout(P.timer); else { tick(); if (P.playing) schedule(); } });
