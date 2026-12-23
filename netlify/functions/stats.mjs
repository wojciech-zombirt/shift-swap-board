// Visit statistics. The page reports a visit and a few actions; GET ?key=ADMIN shows a private summary.
// Devices are stored as short hashes of the random per-browser id (plus the name the person typed in, if any) — no IPs.
import { getStore } from "@netlify/blobs";
const KEY = "stats";
const EVENTS = ["add", "paste", "take", "resolve", "stale", "msg", "post", "alert", "detail", "filter", "intro", "share", "me", "ref"];
const EV_LABEL = { add: "Dodane wpisy", paste: "Wklejone posty", take: "Wzięte zmiany", resolve: "Oznaczone jako załatwione", stale: "Zgłoszone jako nieaktualne", msg: "Kliknięte „Napisz na Messengerze”", post: "Otwarte posty na grupie", alert: "Ustawione alerty", detail: "Otwarte szczegóły", filter: "Użycie filtrów", intro: "Otwarte „Jak działa grafik”", share: "Kliknięte „Wyślij znajomym”", me: "Wpisani (imię)", ref: "Weszli z linku znajomego" };
const tz = { timeZone: "Europe/Warsaw" };
const day = () => new Intl.DateTimeFormat("en-CA", tz).format(new Date());
const hour = () => +new Intl.DateTimeFormat("en-GB", { ...tz, hour: "2-digit", hourCycle: "h23" }).format(new Date());
async function hash(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 6).map((x) => x.toString(16).padStart(2, "0")).join("");
}
const srcOf = (r) => {
  r = String(r || "").toLowerCase();
  if (!r) return "bezpośrednio / link";
  if (r.includes("messenger") || r.includes("m.me")) return "Messenger";
  if (r.includes("facebook") || r.includes("fb.")) return "Facebook";
  if (r.includes("instagram")) return "Instagram";
  if (r.includes("google")) return "Google";
  return "inne";
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|facebot|meta-externalagent|whatsapp|telegram|discord|skype|headless|phantom|python|curl|wget|axios|node-fetch|go-http|java\/|okhttp|lighthouse|pingdom|uptime|monitor|scan/i;
const rnd = (v, step) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.round(+v / step) * step : null);
const geoOf = (ctx) => ({ c: ctx?.geo?.country?.code || "?", cn: ctx?.geo?.country?.name || "nieznany", city: ctx?.geo?.city || "",
  lat: rnd(ctx?.geo?.latitude, 0.01), lon: rnd(ctx?.geo?.longitude, 0.01) });
const num = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));

async function record(store, b, req, ctx) {
  const tok = typeof b.token === "string" && b.token.length >= 16 ? b.token : "";
  if (!tok) return;
  const ua = req.headers.get("user-agent") || "";
  const bot = !ua || BOT_RE.test(ua);
  const id = await hash(tok), d = day(), h = hour(), g = geoOf(ctx);
  const ev = ["view", "human", "time"].includes(b.ev) ? b.ev : EVENTS.includes(b.ev) ? b.ev : null;
  if (!ev) return;
  const sid = typeof b.sid === "string" ? b.sid.slice(0, 24) : "";
  for (let i = 0; i < 5; i++) {
    const cur = await store.getWithMetadata(KEY, { type: "json" });
    const s = cur?.data || {};
    if (s.all && !s.first) { s.first = {}; s.lastSeen = {}; for (const x of s.all) { s.first[x] = d; s.lastSeen[x] = d; } delete s.all; }
    s.days ||= {}; s.first ||= {}; s.lastSeen ||= {}; s.devs ||= {}; s.sess ||= {};
    const t = (s.days[d] ||= {});
    t.dev ||= []; t.newDev ||= []; t.views ||= 0; t.mobile ||= 0; t.desktop ||= 0; t.app ||= 0; t.src ||= {}; t.hours ||= Array(24).fill(0); t.ev ||= {};
    t.raw ||= []; t.bots ||= 0; t.geo ||= {}; t.city ||= {};
    if (bot) {
      if (ev === "view") {
        t.bots++;
        if (g.lat != null) { s.botPts ||= {}; const k = `${rnd(g.lat, 0.5).toFixed(1)},${rnd(g.lon, 0.5).toFixed(1)}|${g.cn}`; s.botPts[k] = (s.botPts[k] || 0) + 1;
          const ks = Object.keys(s.botPts); if (ks.length > 400) delete s.botPts[ks[0]]; }
      }
    } else if (ev === "view") {
      t.views++; t.hours[h]++;
      if (!t.raw.includes(id)) t.raw.push(id);
    } else if (ev === "human") {
      if (!t.dev.includes(id)) {
        t.dev.push(id);
        b.m ? t.mobile++ : t.desktop++;
        if (b.app) t.app++;
        const src = srcOf(b.ref); t.src[src] = (t.src[src] || 0) + 1;
        const gk = `${g.c}|${g.cn}`; t.geo[gk] = (t.geo[gk] || 0) + 1;
        if (g.city) t.city[g.city] = (t.city[g.city] || 0) + 1;
      }
      if (!s.first[id]) { s.first[id] = d; t.newDev.push(id); }
      s.lastSeen[id] = d;
      const dv = (s.devs[id] ||= { f: d, n: 0 });
      const nm0 = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ").slice(0, 60) : "";
      if (nm0) { dv.name = nm0; dv.names = [...new Set([nm0, ...(dv.names || [])])].slice(0, 4); }
      dv.l = new Date().toISOString(); dv.n++; dv.m = !!b.m; dv.app = !!b.app; dv.c = g.c; dv.city = g.city; if (g.lat != null) { dv.lat = +g.lat.toFixed(2); dv.lon = +g.lon.toFixed(2); }
      if (sid && !s.sess[sid]) s.sess[sid] = { id, d, sec: 0, taps: 0, scr: 0, det: 0 };
      if (sid && s.sess[sid]) s.sess[sid].at = Date.now();
    } else if (ev === "time") {
      const ss = sid && s.sess[sid];
      if (ss && ss.id === id) {
        ss.sec = Math.max(ss.sec, num(b.sec, 6 * 3600)); ss.taps = Math.max(ss.taps, num(b.taps, 1e5));
        ss.scr = Math.max(ss.scr, num(b.scr, 1e5)); ss.det = Math.max(ss.det, num(b.det, 1e4));
        ss.at = Date.now(); if (s.devs[id]) s.devs[id].at = ss.at;
      }
    } else {
      t.ev[ev] = (t.ev[ev] || 0) + 1;
      const nm = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ").slice(0, 60) : "";
      const dv = (s.devs[id] ||= { f: d, n: 0, l: new Date().toISOString() });
      if (nm && !bot) { dv.name = nm; dv.names = [...new Set([nm, ...(dv.names || [])])].slice(0, 4); }
      if (!bot) { dv.ev ||= {}; dv.ev[ev] = (dv.ev[ev] || 0) + 1; }
      // came in through a friend's link: credit the friend once per new device (never yourself)
      const from = typeof b.from === "string" && /^[a-z0-9]{6,12}$/.test(b.from) ? b.from : "";
      if (ev === "ref" && from && !bot && dv.ref !== from && !dv.via) {
        dv.via = from; s.refs ||= {}; s.refs[from] = (s.refs[from] || 0) + 1;
      }
    }
    // remember which share-link code belongs to this device (to name who brought whom)
    const myref = typeof b.myref === "string" && /^[a-z0-9]{6,12}$/.test(b.myref) ? b.myref : "";
    if (myref && !bot && s.devs[id] && !s.devs[id].ref) s.devs[id].ref = myref;
    if (!bot && ev !== "view" && ev !== "time") {
      s.recent ||= [];
      s.recent.push({ t: Date.now(), id, ev, ...(ev === "ref" && typeof b.from === "string" ? { from: b.from.slice(0, 12) } : {}), city: g.city, c: g.c, lat: g.lat, lon: g.lon, m: !!(b.m ?? s.devs[id]?.m) });
      const old = Date.now() - 48 * 3600e3;
      s.recent = s.recent.filter((r) => r.t > old).slice(-400);
    }
    for (const k of Object.keys(s.days).sort().slice(0, -120)) delete s.days[k];
    // keep 30 days of sessions (max 6000)
    const cut = new Intl.DateTimeFormat("en-CA", tz).format(new Date(Date.now() - 30 * 864e5));
    let ks = Object.keys(s.sess).filter((k) => s.sess[k].d >= cut);
    if (ks.length > 6000) ks = ks.sort((a, b) => s.sess[a].d.localeCompare(s.sess[b].d)).slice(-6000);
    if (ks.length !== Object.keys(s.sess).length) s.sess = Object.fromEntries(ks.map((k) => [k, s.sess[k]]));
    const r = await store.setJSON(KEY, s, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
    if (r.modified) return;
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 80));
  }
}

function page(s, extra) {
  const days = Object.entries(s.days || {}).sort((a, b) => b[0].localeCompare(a[0]));
  const allDev = Object.keys(s.first || {}).length;
  const since = (n) => { const d = new Date(Date.now() - n * 864e5); return new Intl.DateTimeFormat("en-CA", tz).format(d); };
  const activeIn = (n) => Object.values(s.lastSeen || {}).filter((d) => d >= since(n)).length;
  const back = Object.keys(s.first || {}).filter((id) => s.lastSeen[id] && s.lastSeen[id] > s.first[id]).length;
  const sum = (k) => days.reduce((a, [, t]) => a + (k(t) || 0), 0);
  const today = s.days?.[day()] || null;
  const wk = days.filter(([d]) => d >= since(6));
  const hours = Array(24).fill(0); wk.forEach(([, t]) => (t.hours || []).forEach((v, i) => { hours[i] += v; }));
  const hmax = Math.max(1, ...hours);
  const src = {}; days.forEach(([, t]) => Object.entries(t.src || {}).forEach(([k, v]) => { src[k] = (src[k] || 0) + v; }));
  const srcTot = Object.values(src).reduce((a, b) => a + b, 0) || 1;
  const mob = sum((t) => t.mobile), desk = sum((t) => t.desktop);
  const fmtS = (x) => x < 60 ? `${x} s` : x < 3600 ? `${Math.floor(x / 60)} min ${x % 60 ? (x % 60) + " s" : ""}`.trim() : `${Math.floor(x / 3600)} h ${Math.round((x % 3600) / 60)} min`;
  const sessAll = Object.values(s.sess || {});
  const sess7 = sessAll.filter((x) => x.d >= since(6));
  const secs = sess7.map((x) => x.sec).sort((a, b) => a - b);
  const median = secs.length ? secs[Math.floor(secs.length / 2)] : 0;
  const avg = secs.length ? Math.round(secs.reduce((a, b) => a + b, 0) / secs.length) : 0;
  const pct = (n, of) => of ? Math.round((n / of) * 100) + "%" : "–";
  const clicked = sess7.filter((x) => x.taps > 0).length, opened = sess7.filter((x) => x.det > 0).length;
  const BK = [["&lt; 10 s", 0, 10], ["10–30 s", 10, 30], ["30 s – 2 min", 30, 120], ["2–5 min", 120, 300], ["5+ min", 300, 1e9]];
  const bk = BK.map(([l, a, b]) => [l, sess7.filter((x) => x.sec >= a && x.sec < b).length]);
  const bkMax = Math.max(1, ...bk.map((x) => x[1]));
  const geo = {}, city = {}; days.filter(([d]) => d >= since(29)).forEach(([, t]) => {
    Object.entries(t.geo || {}).forEach(([k, v]) => { geo[k] = (geo[k] || 0) + v; });
    Object.entries(t.city || {}).forEach(([k, v]) => { city[k] = (city[k] || 0) + v; }); });
  const geoTot = Object.values(geo).reduce((a, b) => a + b, 0);
  const plTot = Object.entries(geo).filter(([k]) => k.startsWith("PL|")).reduce((a, [, v]) => a + v, 0);
  const filtered = (t) => (t.bots || 0) + (t.raw || []).filter((x) => !t.dev.includes(x)).length;
  const bySess = {}; sessAll.forEach((x) => { const o = (bySess[x.id] ||= { sec: 0, taps: 0, det: 0, n: 0 }); o.sec += x.sec; o.taps += x.taps; o.det += x.det; o.n++; });
  const whenTxt = (iso) => new Intl.DateTimeFormat("pl-PL", { ...tz, day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  const DONE = { take: "wziął", add: "dodał", paste: "wkleił", resolve: "załatwione", stale: "nieaktualne", msg: "Messenger", alert: "alert", share: "udostępnił" };
  const doneTxt = (e) => Object.entries(DONE).filter(([k]) => e?.[k]).map(([k, l]) => `${l} ×${e[k]}`).join(", ") || '<span style="color:#9a9ba0">–</span>';
  const devRows = Object.entries(s.devs || {}).filter(([, v]) => v.l).sort((a, b) => b[1].l.localeCompare(a[1].l)).slice(0, 150).map(([id, v]) => {
    const o = bySess[id] || { sec: 0, taps: 0, det: 0, n: 0 };
    const lvl = o.det >= 3 || o.sec >= 120 ? "aktywny" : o.taps > 0 || o.sec >= 20 ? "przeglądał" : "tylko zajrzał";
    const nd = new Set(sessAll.filter((x) => x.id === id).map((x) => x.d)).size;
    return `<tr><td>#${id.slice(0, 4)}</td><td style="text-align:left">${v.names?.length ? "<b>" + esc(v.names.join(" / ")) + "</b>" : '<span style="color:#9a9ba0">–</span>'}${nd > 1 ? ' <span style="background:#f3e3b5;border-radius:5px;padding:0 5px;font-size:11px">wraca · ' + nd + " dni</span>" : ""}</td><td>${v.m ? "telefon" : "komputer"}${v.app ? " (apka)" : ""}</td><td>${esc(v.city || "")}${v.city ? ", " : ""}${esc(v.c || "?")}</td>
      <td>${whenTxt(v.l)}</td><td>${v.n}</td><td>${fmtS(o.sec)}</td><td>${o.taps}</td><td>${o.det}</td><td style="text-align:left;white-space:nowrap">${doneTxt(v.ev)}</td><td>${v.ref && s.refs?.[v.ref] ? "<b>" + s.refs[v.ref] + "</b>" : "–"}</td><td>${lvl}</td></tr>`; }).join("");
  const cut30 = since(29), pts = {};
  Object.entries(s.devs || {}).forEach(([id, v]) => {
    if (v.lat == null || !v.l || v.l.slice(0, 10) < cut30) return;
    const k = v.city ? `${v.city}|${v.c}` : `${(Math.round(v.lat / 0.05) * 0.05).toFixed(2)},${(Math.round(v.lon / 0.05) * 0.05).toFixed(2)}`;
    const o = bySess[id] || { sec: 0, taps: 0, det: 0 };
    const p = (pts[k] ||= { lat: 0, lon: 0, n: 0, act: 0, sec: 0, city: {} });
    p.lat += v.lat; p.lon += v.lon; p.n++; p.sec += o.sec; if (o.det >= 3 || o.sec >= 120) p.act++;
    if (v.city) p.city[v.city] = (p.city[v.city] || 0) + 1;
  });
  const mapPts = Object.values(pts).map((p) => ({ lat: +(p.lat / p.n).toFixed(3), lon: +(p.lon / p.n).toFixed(3), n: p.n, act: p.act,
    avg: Math.round(p.sec / p.n), city: Object.entries(p.city).sort((a, b) => b[1] - a[1])[0]?.[0] || "" }));
  const botPts = Object.entries(s.botPts || {}).map(([k, n]) => { const [ll, cn] = k.split("|"); const [lat, lon] = ll.split(",").map(Number); return { lat, lon, n, cn }; });
  const card = (n, l) => `<div class="c"><b>${n}</b><span>${l}</span></div>`;
  const evTot = (k) => sum((t) => t.ev?.[k]);
  const rows = days.map(([d, t]) => `<tr><td>${d}</td><td>${t.dev.length}</td><td>${(t.newDev || []).length}</td><td>${t.views}</td>
    <td>${t.dev.length && (t.mobile || t.desktop) ? Math.round(((t.mobile || 0) / t.dev.length) * 100) + "%" : "–"}</td><td>${t.src?.Facebook || 0}</td>
    <td>${t.ev?.add || 0}${t.ev?.paste ? " + " + t.ev.paste : ""}</td><td>${(t.ev?.take || 0) + (t.ev?.resolve || 0)}</td><td>${t.ev?.alert || 0}</td><td>${filtered(t)}</td></tr>`).join("");
  return `<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Statystyki · Grafik zamian</title>
<style>
.osm-soft{filter:saturate(.55) brightness(1.04) contrast(.92)}
.livebar{display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 10px}
.lv{display:flex;align-items:baseline;gap:7px;background:#fff;border:1px solid #dcdad3;border-radius:999px;padding:7px 14px}
.lv b{font-size:18px}.lv span{font-size:12px;color:#6b6c70}
.pulse{width:9px;height:9px;border-radius:50%;background:#2a9d5c;align-self:center;box-shadow:0 0 0 0 rgba(42,157,92,.6);animation:lp 1.8s infinite}
@keyframes lp{70%{box-shadow:0 0 0 9px rgba(42,157,92,0)}100%{box-shadow:0 0 0 0 rgba(42,157,92,0)}}
.feedhd{padding:10px 14px 4px;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.4px;color:#6b6c70;border-top:1px solid #ebe9e3}
#feed{max-height:290px;overflow:auto}
.ev{display:flex;gap:10px;padding:8px 14px;border-top:1px solid #f1efea;font-size:13px;animation:fin .5s ease}.ev.new{background:#eef7f1}
@keyframes fin{from{opacity:0;transform:translateY(-4px)}to{opacity:1}}
.ev .ic{flex:none;width:28px;height:28px;border-radius:50%;background:#f1efea;display:flex;align-items:center;justify-content:center;font-size:14px}
.ev .m{color:#8b8c90;font-size:12px}
.tg{display:inline-block;font-size:10px;padding:1px 6px;border-radius:6px;margin-left:4px;vertical-align:1px}.tg.on{background:#dff2e7;color:#1b6e3a}.tg.bk{background:#f6ebcf;color:#8a5a00}
.blipdot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#2a9d5c;box-shadow:0 0 6px 2px rgba(42,157,92,.5);margin-right:6px;vertical-align:-1px}
.blip{position:relative;width:14px;height:14px}
.blip b{position:absolute;inset:0;border-radius:50%;background:#2a9d5c;border:2px solid #fff;box-shadow:0 0 10px 3px rgba(42,157,92,.5)}
.blip.act b{background:#e09b12;box-shadow:0 0 12px 4px rgba(224,155,18,.55)}
.blip::before,.blip::after{content:"";position:absolute;inset:-4px;border-radius:50%;border:2px solid rgba(42,157,92,.6);animation:rip 2.2s ease-out infinite}
.blip.act::before,.blip.act::after{border-color:rgba(224,155,18,.6)}
.blip::after{animation-delay:1.1s}.blip.old::before,.blip.old::after{display:none}
@keyframes rip{from{transform:scale(.6);opacity:1}to{transform:scale(3.2);opacity:0}}
.mapcard{background:#fff;border:1px solid #dcdad3;border-radius:14px;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.04)}
#map{height:420px;background:#eef0ec}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;padding:10px 14px;font-size:12px;color:#3a3b3e;border-top:1px solid #ebe9e3}
.legend .mut{color:#8b8c90;margin-left:auto}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;vertical-align:-1px}
.dot.a{background:#2f6f6a}.dot.p{background:#8fbfb9}.dot.b{background:#b9b7b0}
.pin{display:flex;align-items:center;justify-content:center;border-radius:50%;color:#fff;font:600 12px system-ui,sans-serif;
  border:2px solid #fff;box-shadow:0 2px 8px rgba(20,40,38,.35);transition:transform .15s}
.pin:hover{transform:scale(1.08)}
.pin.ring::after{content:"";position:absolute;inset:-7px;border-radius:50%;border:2px solid rgba(47,111,106,.35);animation:pulse 2.4s ease-out infinite}
@keyframes pulse{from{transform:scale(.7);opacity:1}to{transform:scale(1.35);opacity:0}}
.mapbtns{display:flex;background:#fff;border-radius:10px;box-shadow:0 1px 6px rgba(0,0,0,.15);overflow:hidden}
.mapbtns button{border:0;background:#fff;padding:7px 11px;font:500 12px system-ui,sans-serif;color:#3a3b3e;cursor:pointer}
.mapbtns button.on{background:#2f6f6a;color:#fff}
.leaflet-popup-content{font:13px/1.45 system-ui,sans-serif;margin:10px 14px}.leaflet-popup-content b{font-size:14px}
.leaflet-container a.leaflet-popup-close-button{top:4px;right:4px}
body{font:14px/1.45 system-ui,-apple-system,sans-serif;margin:0;padding:20px;color:#1c1d1f;background:#f6f5f1;max-width:980px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:26px 0 8px;text-transform:uppercase;letter-spacing:.4px;color:#6b6c70}
p.s{color:#6b6c70;margin:0 0 16px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.c{background:#fff;border:1px solid #dcdad3;border-radius:10px;padding:12px}.c b{display:block;font-size:24px}.c span{color:#6b6c70;font-size:12px}
table{border-collapse:collapse;background:#fff;width:100%;font-size:13px}td,th{border:1px solid #dcdad3;padding:7px 10px;text-align:right;white-space:nowrap}
th{background:#ebe9e3;font-weight:600}th:first-child,td:first-child{text-align:left}
.wrap{overflow-x:auto}
.bars{display:flex;align-items:flex-end;gap:3px;height:120px;background:#fff;border:1px solid #dcdad3;border-radius:10px;padding:10px 10px 0}
.bars div{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%}
.bars i{display:block;width:100%;background:#1c1d1f;border-radius:3px 3px 0 0;min-height:1px}.bars small{font-size:10px;color:#6b6c70;padding:3px 0}
.row{display:flex;justify-content:space-between;background:#fff;border:1px solid #dcdad3;border-radius:8px;padding:8px 12px;margin-top:6px}
.bar{height:6px;background:#ebe9e3;border-radius:3px;margin-top:4px}.bar i{display:block;height:100%;background:#2f6f6a;border-radius:3px}
</style></head><body>
<h1>Grafik zamian — statystyki</h1><p class="s">„Osoba” = jedno urządzenie, liczone dopiero gdy ktoś naprawdę coś robi (dotyk albo przewijanie). Boty i podglądy linków są odfiltrowane. Twoje urządzenia z linkiem administratora albo #ja się nie liczą.</p>
<div class="livebar"><div class="lv"><i class="pulse"></i><b id="lvOn">–</b><span>teraz online</span></div><div class="lv"><b id="lvH">–</b><span>wejść w ostatniej godzinie</span></div><div class="lv"><b>${today ? today.dev.length : 0}</b><span>osób dzisiaj</span></div></div>
<div class="mapcard"><div class="feedhd">Na żywo · ostatnie zdarzenia <span class="mut" id="lvUpd"></span></div><div id="feed"><p class="s" style="padding:0 14px 12px">Ładowanie…</p></div></div>
<h2>Liczby</h2>
<div class="cards">
${card(today ? today.dev.length : 0, "prawdziwych osób dzisiaj")}${card(today ? today.views : 0, "wejść dzisiaj")}
${card(today ? filtered(today) : 0, "odfiltrowane dzisiaj (boty, podglądy linków)")}${card(geoTot ? pct(plTot, geoTot) : "–", "z Polski (30 dni)")}
${card(activeIn(6), "osób w ostatnich 7 dniach")}${card(allDev, "osób łącznie")}
${card(back, "wróciło drugi raz (inny dzień)")}${card(mob + desk ? Math.round((mob / (mob + desk)) * 100) + "%" : "–", "na telefonie")}
${card(extra.free, "wolnych wpisów teraz")}${card(extra.alerts, "aktywnych alertów")}
</div>
<h2>Ile czasu i czy klikają (ostatnie 7 dni)</h2>
<p class="s">Liczony jest tylko aktywny czas: strona otwarta na ekranie i ktoś coś robi (dotyk, przewijanie) w ostatniej minucie.</p>
<div class="cards">${card(sess7.length, "wizyt")}${card(fmtS(median), "typowa wizyta (mediana)")}${card(fmtS(avg), "średnio na wizytę")}
${card(pct(clicked, sess7.length), "wizyt z kliknięciem")}${card(pct(opened, sess7.length), "otworzyło jakiś wpis")}${card(sess7.length - clicked, "nic nie kliknęli")}</div>
<div style="margin-top:8px">${bk.map(([l, v]) => `<div class="row"><span>${l}</span><b>${v}</b></div><div class="bar"><i style="width:${(v / bkMax) * 100}%"></i></div>`).join("")}</div>
<h2>Skąd fizycznie (30 dni, prawdziwe osoby)</h2>
${Object.entries(geo).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="row"><span>${esc(k.split("|")[1])}</span><b>${v}</b></div>`).join("") || '<p class="s">Brak danych (zbierane od teraz).</p>'}
${Object.keys(city).length ? `<p class="s" style="margin-top:8px">Miasta (przybliżone, sieć komórkowa może pokazać sąsiednie): ${Object.entries(city).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${esc(k)} ${v}`).join(" · ")}</p>` : ""}
<h2>Co ludzie robią (łącznie)</h2>
<div class="cards">${EVENTS.map((k) => card(evTot(k), EV_LABEL[k])).join("")}</div>
<h2>Skąd przychodzą (nowe osoby)</h2>
${Object.entries(src).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="row"><span>${esc(k)}</span><b>${v} (${Math.round((v / srcTot) * 100)}%)</b></div><div class="bar"><i style="width:${(v / srcTot) * 100}%"></i></div>`).join("") || '<p class="s">Brak danych.</p>'}
<h2>O której godzinie (ostatnie 7 dni, wejścia)</h2>
<div class="bars">${hours.map((v, i) => `<div title="${i}:00 — ${v}"><i style="height:${(v / hmax) * 100}%"></i><small>${i}</small></div>`).join("")}</div>
<h2>Urządzenia (ostatnie 30 dni)</h2>
<p class="s">Każde urządzenie ma losowy numer; imię widać, jeśli ktoś je podał przy braniu albo dodawaniu zmiany. Czas i kliknięcia z ostatnich 30 dni. Żeby Twój drugi telefon/komputer się nie liczył, otwórz na nim raz: <b>zmiany-ratownicy.netlify.app/#ja</b></p>
<div class="wrap"><table><tr><th>Nr</th><th>Kto</th><th>Urządzenie</th><th>Miejsce</th><th>Ostatnio</th><th>Wizyty</th><th>Czas</th><th>Kliknięcia</th><th>Otwarte wpisy</th><th>Co robił</th><th>Przyprowadził</th><th>Ocena</th></tr>
${devRows || '<tr><td colspan="10">Zbierane od teraz.</td></tr>'}</table></div>
<h2>Dzień po dniu</h2>
<div class="wrap"><table><tr><th>Dzień</th><th>Osoby</th><th>Nowe</th><th>Wejścia</th><th>Telefon</th><th>Z FB</th><th>Dodane</th><th>Wzięte</th><th>Alerty</th><th>Odfiltr.</th></tr>
${rows || '<tr><td colspan="10">Jeszcze nikt nie wszedł.</td></tr>'}</table></div>
<script>
(function () {
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // ----- live: who is here now (refreshes every 10 s) -----
  const KEY = new URLSearchParams(location.search).get("key") || "";
  const IC = { human: "👋", detail: "👀", filter: "🔎", take: "✅", resolve: "✔️", add: "➕", paste: "📋", alert: "🔔", stale: "🚫", msg: "💬", post: "↗️", me: "🙋", share: "📤", intro: "❔", ref: "🤝" };
  const ago = (ms) => { const x = Math.max(0, Math.round(ms / 1000)); return x < 60 ? "przed chwilą" : x < 3600 ? Math.floor(x / 60) + " min temu" : Math.floor(x / 3600) + " h temu"; };
  let seen = new Set(), first = true;
  async function tick() {
    let d; try { d = await (await fetch("/api/stats?feed=1&key=" + encodeURIComponent(KEY), { cache: "no-store" })).json(); } catch { return; }
    const now = d.now;
    document.getElementById("lvOn").textContent = d.online;
    document.getElementById("lvH").textContent = d.recent.filter((r) => r.ev === "human" && now - r.t < 3600e3).length;
    document.getElementById("lvUpd").textContent = "· odświeżane co 10 s";
    document.getElementById("feed").innerHTML = d.recent.length ? d.recent.slice(0, 40).map((r) => {
      const id = r.t + r.dev + r.ev, nw = !first && !seen.has(id);
      return '<div class="ev' + (nw ? " new" : "") + '"><div class="ic">' + (IC[r.ev] || "•") + '</div><div><b>' + esc(r.name || "Urządzenie #" + r.dev) + "</b> " + esc(r.txt) +
        (r.online ? '<span class="tg on">online</span>' : "") + (r.back ? '<span class="tg bk">wraca</span>' : "") +
        '<div class="m">' + esc(r.city || "nieznane miasto") + " · " + (r.m ? "telefon" : "komputer") + " · " + ago(now - r.t) + "</div></div></div>";
    }).join("") : '<p class="s" style="padding:0 14px 12px">Jeszcze nic. Zdarzenia pojawią się tutaj, gdy ktoś wejdzie.</p>';
    d.recent.forEach((r) => seen.add(r.t + r.dev + r.ev)); first = false;
  }
  tick(); setInterval(tick, 10000);
})();
</script>
</body></html>`;
}

export default async (req, context) => {
  const store = getStore({ name: "swaps", consistency: "strong" });
  if (req.method === "POST") {
    let b = {}; try { b = await req.json(); } catch {}
    await record(store, b, req, context).catch(() => {});
    return new Response(null, { status: 204 });
  }
  const refQ = new URL(req.url).searchParams.get("ref");
  if (refQ && /^[a-z0-9]{6,12}$/.test(refQ)) {
    const s0 = (await store.get(KEY, { type: "json" })) || {};
    return Response.json({ n: s0.refs?.[refQ] || 0 }, { headers: { "cache-control": "no-store" } });
  }
  const admin = Netlify.env.get("ADMIN_KEY");
  if (!admin || new URL(req.url).searchParams.get("key") !== admin) return new Response("Brak dostępu", { status: 403 });
  const s = (await store.get(KEY, { type: "json" })) || {};
  const qs = new URL(req.url).searchParams;
  if (qs.get("feed")) return Response.json(feed(s), { headers: { "cache-control": "no-store" } });
  if (qs.get("live")) return new Response(livePage(qs.get("key")), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  // migrate the first simple counter format
  if (s.all && !s.first) { s.first = {}; s.lastSeen = {}; for (const id of s.all) { s.first[id] = day(); s.lastSeen[id] = day(); } }
  const today = day();
  const entries = ((await store.get("entries", { type: "json" })) || []).filter((e) => e.date >= today);
  const subs = (await store.get("push-subs", { type: "json" })) || [];
  return new Response(page(s, { key: qs.get("key"), free: entries.filter((e) => !e.takenBy).length, alerts: subs.length }),
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
};
export const config = { path: "/api/stats" };

// ---------- live view ----------
const EV_TXT = { human: "wszedł na stronę", detail: "otworzył wpis", filter: "użył filtra", intro: "przeczytał „Jak to działa”", share: "udostępnił stronę", me: "wpisał się", ref: "wszedł z linku od znajomego", take: "wziął zmianę", resolve: "oznaczył jako załatwione",
  add: "dodał wpis", paste: "wkleił posty", alert: "ustawił alert", stale: "zgłosił wpis jako nieaktualny", msg: "napisał na Messengerze", post: "otworzył post na grupie" };
function feed(s) {
  const now = Date.now(), devs = s.devs || {};
  const onlineIds = new Set(Object.values(s.sess || {}).filter((x) => x.at && now - x.at < 90e3).map((x) => x.id));
  const days = (id) => new Set(Object.values(s.sess || {}).filter((x) => x.id === id).map((x) => x.d)).size;
  const recent = (s.recent || []).slice(-80).reverse().map((r) => ({
    t: r.t, ev: r.ev, txt: r.ev === "ref" && r.from ? "wszedł z linku od " + (Object.values(devs).find((v) => v.ref === r.from)?.name || "znajomego") : EV_TXT[r.ev] || r.ev, dev: r.id.slice(0, 4), name: devs[r.id]?.name || "", city: r.city || "", c: r.c || "",
    lat: r.lat, lon: r.lon, m: r.m, back: days(r.id) > 1, online: onlineIds.has(r.id) }));
  const today = s.days?.[day()];
  return { now, online: onlineIds.size, today: today ? today.dev.length : 0, recent };
}
function livePage(key) {
  const k = JSON.stringify(String(key || "")).replace(/</g, "\\u003c");
  return `<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Na żywo · Grafik zamian</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#0e1113;color:#e8eae9;font:14px/1.4 system-ui,-apple-system,sans-serif}
.top{position:absolute;z-index:600;left:12px;right:12px;top:12px;display:flex;gap:8px;flex-wrap:wrap;pointer-events:none}
.chip{pointer-events:auto;background:rgba(18,22,24,.82);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:10px 14px}
.chip b{font-size:22px;display:block;line-height:1.1}.chip span{font-size:11px;color:#9aa3a1;text-transform:uppercase;letter-spacing:.5px}
.live{display:flex;align-items:center;gap:10px}.live i{width:10px;height:10px;border-radius:50%;background:#3ddc97;box-shadow:0 0 0 0 rgba(61,220,151,.7);animation:lp 1.8s infinite}
@keyframes lp{70%{box-shadow:0 0 0 10px rgba(61,220,151,0)}100%{box-shadow:0 0 0 0 rgba(61,220,151,0)}}
.chip a{color:#9aa3a1;text-decoration:none;font-size:12px}
#map{position:absolute;inset:0 0 38vh 0;background:#0e1113}
.feed{position:absolute;left:0;right:0;bottom:0;height:38vh;overflow:auto;background:#121618;border-top:1px solid rgba(255,255,255,.07);padding:6px 0}
@media(min-width:900px){#map{inset:0 360px 0 0}.feed{left:auto;top:0;width:360px;height:auto;border-top:0;border-left:1px solid rgba(255,255,255,.07)}.top{right:372px}}
.feed h3{margin:8px 16px;font-size:11px;color:#9aa3a1;text-transform:uppercase;letter-spacing:.6px;font-weight:600}
.ev{display:flex;gap:12px;padding:9px 16px;border-bottom:1px solid rgba(255,255,255,.04);animation:in .5s ease}
.ev.new{background:rgba(61,220,151,.07)}@keyframes in{from{opacity:0;transform:translateY(-6px)}to{opacity:1}}
.ev .ic{flex:none;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:15px;background:#1d2427}
.ev .ic.take,.ev .ic.add{background:#1f4b3b}.ev .ic.detail{background:#203a44}
.ev .w{flex:1;min-width:0}.ev .w b{font-weight:600}.ev .m{color:#8c9593;font-size:12px}
.tag{display:inline-block;font-size:10px;padding:1px 6px;border-radius:6px;margin-left:4px;vertical-align:1px}
.tag.on{background:#1f4b3b;color:#7ff0bd}.tag.bk{background:#3a3220;color:#f0cf7f}
.empty{color:#8c9593;padding:16px}
.blip{position:relative;width:14px;height:14px}
.blip b{position:absolute;inset:0;border-radius:50%;background:#3ddc97;box-shadow:0 0 12px 3px rgba(61,220,151,.55)}
.blip.act b{background:#ffd166;box-shadow:0 0 14px 4px rgba(255,209,102,.6)}
.blip::before,.blip::after{content:"";position:absolute;inset:-4px;border-radius:50%;border:2px solid rgba(61,220,151,.6);animation:rip 2.2s ease-out infinite}
.blip.act::before,.blip.act::after{border-color:rgba(255,209,102,.6)}
.blip::after{animation-delay:1.1s}.blip.old::before,.blip.old::after{display:none}
@keyframes rip{from{transform:scale(.6);opacity:1}to{transform:scale(3.2);opacity:0}}
.osm-dark{filter:invert(1) hue-rotate(180deg) brightness(.82) contrast(.9) saturate(.35)}.leaflet-container{background:#0e1113}.leaflet-bar a{background:#1a2023!important;color:#e8eae9!important;border-color:#2a3236!important}.leaflet-control-attribution{background:rgba(14,17,19,.7)!important;color:#6d7573!important}.leaflet-control-attribution a{color:#8c9593!important}
.leaflet-popup-content-wrapper,.leaflet-popup-tip{background:#1a2023;color:#e8eae9}.leaflet-popup-content{margin:10px 14px;font:13px/1.45 system-ui,sans-serif}
</style></head><body>
<div id="map"></div>
<div class="top">
  <div class="chip live"><i></i><div><b id="on">–</b><span>teraz online</span></div></div>
  <div class="chip"><b id="td">–</b><span>osób dzisiaj</span></div>
  <div class="chip"><b id="h1">–</b><span>wejść w ostatniej godzinie</span></div>
  <div class="chip" style="display:flex;align-items:center"><a id="back" href="#">← pełne statystyki</a></div>
</div>
<div class="feed"><h3>Na żywo · ostatnie zdarzenia</h3><div id="list"><p class="empty">Ładowanie…</p></div></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
const KEY = ${k};
document.getElementById("back").href = "/api/stats?key=" + encodeURIComponent(KEY);
const IC = { human: "👋", detail: "👀", filter: "🔎", take: "✅", resolve: "✔️", add: "➕", paste: "📋", alert: "🔔" };
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ago = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? "przed chwilą" : s < 3600 ? Math.floor(s / 60) + " min temu" : Math.floor(s / 3600) + " h temu"; };
let map = null, layer = null, seen = new Set(), first = true, fitted = false;
if (window.L) {
  map = L.map("map", { zoomControl: false, attributionControl: true }).setView([51.9, 19.4], 6);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, referrerPolicy: "strict-origin-when-cross-origin", className: "osm-dark", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
  L.control.zoom({ position: "bottomright" }).addTo(map);
  layer = L.layerGroup().addTo(map);
}
async function tick() {
  let d; try { d = await (await fetch("/api/stats?feed=1&key=" + encodeURIComponent(KEY), { cache: "no-store" })).json(); } catch { return; }
  const now = d.now;
  document.getElementById("on").textContent = d.online;
  document.getElementById("td").textContent = d.today;
  document.getElementById("h1").textContent = d.recent.filter((r) => r.ev === "human" && now - r.t < 3600e3).length;
  // feed
  const list = document.getElementById("list");
  list.innerHTML = d.recent.length ? d.recent.slice(0, 60).map((r) => {
    const id = r.t + r.dev + r.ev, isNew = !first && !seen.has(id);
    const who = r.name ? "<b>" + esc(r.name) + "</b>" : "<b>Urządzenie #" + esc(r.dev) + "</b>";
    return '<div class="ev' + (isNew ? " new" : "") + '"><div class="ic ' + r.ev + '">' + (IC[r.ev] || "•") + '</div><div class="w">' + who + " " + esc(r.txt) +
      (r.online ? '<span class="tag on">online</span>' : "") + (r.back ? '<span class="tag bk">wraca</span>' : "") +
      '<div class="m">' + esc(r.city || "nieznane miasto") + " · " + (r.m ? "telefon" : "komputer") + " · " + ago(now - r.t) + "</div></div></div>";
  }).join("") : '<p class="empty">Jeszcze nic. Zdarzenia pojawią się tutaj, gdy ktoś wejdzie.</p>';
  d.recent.forEach((r) => seen.add(r.t + r.dev + r.ev)); first = false;
  // map: devices active in the last 30 min, newest event per device
  if (!map) return;
  layer.clearLayers();
  const per = {}; d.recent.forEach((r) => { if (r.lat == null || now - r.t > 30 * 60e3) return; if (!per[r.dev]) per[r.dev] = r; });
  const pts = Object.values(per);
  pts.forEach((r, i) => {
    const age = (now - r.t) / (30 * 60e3), act = ["take", "add", "detail", "alert", "resolve"].includes(r.ev);
    const hsh = (x) => { let h = 0; for (const c of r.dev + x) h = (h * 31 + c.charCodeAt(0)) | 0; return ((h % 1000) / 1000) - .5; }; // stable spread per device
    const icon = L.divIcon({ className: "", iconSize: [14, 14], iconAnchor: [7, 7], html: '<div class="blip' + (act ? " act" : "") + (age > .5 ? " old" : "") + '" style="opacity:' + Math.max(.25, 1 - age).toFixed(2) + '"><b></b></div>' });
    L.marker([r.lat + hsh("a") * 0.03, r.lon + hsh("b") * 0.045], { icon }).bindPopup("<b>" + esc(r.name || "Urządzenie #" + r.dev) + "</b><br>" + esc(r.city || "") + "<br>" + esc(r.txt) + " · " + ago(now - r.t)).addTo(layer);
  });
  if (!fitted && pts.length) { fitted = true; if (pts.length === 1) map.setView([pts[0].lat, pts[0].lon], 9); else map.fitBounds(pts.map((r) => [r.lat, r.lon]), { padding: [80, 80], maxZoom: 10 }); }
}
tick(); setInterval(tick, 10000);
</script></body></html>`;
}
