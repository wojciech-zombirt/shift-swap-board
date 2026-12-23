// Web Push alerts: a device saves a filter; when a matching new entry appears, it gets a notification.
import webpush from "web-push";
import P from "./parse.cjs";

const SUBS = "push-subs", VAPID = "vapid";
const MAX_SUBS = 3000, MAX_PER_DEVICE = 10;
const TYPE = { oddam: "Oddam", przyjme: "Przyjmę", zamienie: "Zamienię" };
const POOL = { fala: "Fala", zatoka: "Zatoka", styrska: "Styrska" };
const DOW = ["nd", "pn", "wt", "śr", "cz", "pt", "sb"];
const isoOk = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);

export async function vapid(store) {
  let v = await store.get(VAPID, { type: "json" });
  if (v?.publicKey) return v;
  const k = webpush.generateVAPIDKeys();
  await store.setJSON(VAPID, k, { onlyIfNew: true });
  return (await store.get(VAPID, { type: "json" })) || k;
}

// sanitize a filter coming from the browser
export function cleanFilter(f = {}) {
  const pick = (arr, ok) => [...new Set((Array.isArray(arr) ? arr : []).filter((x) => ok.includes(x)))];
  const dates = [...new Set((Array.isArray(f.dates) ? f.dates : []).filter(isoOk))].sort().slice(0, 31);
  return {
    types: pick(f.types, Object.keys(TYPE)),
    pools: pick(f.pools, Object.keys(POOL)),
    shift: ["rano", "popo", "part"].includes(f.shift) ? f.shift : "",
    dates,
    from: !dates.length && isoOk(f.from) ? f.from : "",
    to: !dates.length && isoOk(f.to) ? f.to : "",
    premia: f.premia === true,
  };
}

export function matches(f, e) {
  if (e.takenBy) return false;
  if (f.types.length && !f.types.includes(e.type)) return false;
  if (f.pools.length && !f.pools.includes(e.pool)) return false;
  if (f.premia && !e.premia) return false;
  if (f.shift) { const sl = P.shiftSlots(e.shift); if (sl.size && !sl.has(f.shift)) return false; }
  if (f.dates.length && !f.dates.includes(e.date)) return false;
  if (f.from && e.date < f.from) return false;
  if (f.to && e.date > f.to) return false;
  return true;
}

const line = (e) => {
  const d = new Date(`${e.date}T12:00:00Z`);
  return `${TYPE[e.type]} · ${POOL[e.pool]} · ${DOW[d.getUTCDay()]} ${d.getUTCDate()}.${d.getUTCMonth() + 1}${e.shift ? " · " + e.shift : ""}${e.premia ? " · PREMIA" : ""} — ${e.name}`;
};

async function send(store, sub, payload) {
  const v = await vapid(store);
  webpush.setVapidDetails("mailto:zmiany-ratownicy@example.com", v.publicKey, v.privateKey);
  return webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 6 * 3600, timeout: 5000, urgency: "high" });
}

// called after new entries are saved (site, paste or Facebook sync)
export async function notifyNew(store, created) {
  if (!created?.length) return 0;
  const subs = (await store.get(SUBS, { type: "json" })) || [];
  if (!subs.length) return 0;
  const dead = new Set();
  let sent = 0;
  await Promise.allSettled(subs.map(async (s) => {
    const hits = created.filter((e) => e.token !== s.token && matches(s.filter, e));
    if (!hits.length) return;
    const payload = hits.length === 1
      ? { title: "Nowy wpis pasujący do Twojego alertu", body: line(hits[0]), url: `/?d=${hits[0].date}#e=${hits[0].id}`, tag: hits[0].id }
      : { title: `${hits.length} nowe wpisy pasujące do alertu`, body: hits.slice(0, 4).map(line).join("\n"), url: `/?d=${hits[0].date}`, tag: "multi-" + hits[0].id };
    try { await send(store, s.sub, payload); sent++; } catch (err) { if ([404, 410].includes(err?.statusCode)) dead.add(s.id); }
  }));
  if (dead.size) await saveSubs(store, (list) => list.filter((s) => !dead.has(s.id)));
  return sent;
}

async function saveSubs(store, fn) {
  for (let i = 0; i < 6; i++) {
    const cur = await store.getWithMetadata(SUBS, { type: "json" });
    const next = fn(cur?.data || []);
    const r = await store.setJSON(SUBS, next, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
    if (r.modified) return next;
    await new Promise((res) => setTimeout(res, 50 + Math.random() * 100));
  }
  throw new Error("busy");
}

const validSub = (s) => s && typeof s.endpoint === "string" && /^https:\/\//.test(s.endpoint) && s.endpoint.length < 1000
  && typeof s.keys?.p256dh === "string" && typeof s.keys?.auth === "string";

export async function pushApi(req, store) {
  if (req.method === "GET") return Response.json({ publicKey: (await vapid(store)).publicKey });
  let b; try { b = await req.json(); } catch { return Response.json({ error: "Niepoprawne dane" }, { status: 400 }); }
  const token = typeof b?.token === "string" && b.token.length >= 16 ? b.token.slice(0, 80) : null;
  if (!token) return Response.json({ error: "Brak identyfikatora urządzenia. Odśwież stronę." }, { status: 400 });
  const endpoint = typeof b?.endpoint === "string" ? b.endpoint : b?.sub?.endpoint;
  const mine = (s) => s.token === token && s.sub.endpoint === endpoint;

  if (b.action === "list") {
    const subs = (await store.get(SUBS, { type: "json" })) || [];
    return Response.json({ alerts: subs.filter(mine).map((s) => ({ id: s.id, filter: s.filter })) });
  }
  if (b.action === "add") {
    if (!validSub(b.sub)) return Response.json({ error: "Przeglądarka nie dała zgody na powiadomienia." }, { status: 400 });
    const filter = cleanFilter(b.filter);
    const sub = { endpoint: b.sub.endpoint, keys: { p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth } };
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    try {
      await saveSubs(store, (list) => {
        if (list.filter((s) => s.sub.endpoint === sub.endpoint).length >= MAX_PER_DEVICE) throw Object.assign(new Error("limit"), { code: 429 });
        return [...list.slice(-(MAX_SUBS - 1)), { id, token, sub, filter, created: new Date().toISOString() }];
      });
    } catch (e) {
      return Response.json({ error: e.code === 429 ? `Najwyżej ${MAX_PER_DEVICE} alertów na urządzenie.` : "Serwer jest zajęty, spróbuj ponownie." }, { status: e.code || 503 });
    }
    return Response.json({ id, filter });
  }
  if (b.action === "delete") {
    await saveSubs(store, (list) => list.filter((s) => !(s.id === b.id && s.token === token)));
    return Response.json({ ok: true });
  }
  if (b.action === "test") {
    const subs = (await store.get(SUBS, { type: "json" })) || [];
    const s = subs.find(mine) || (validSub(b.sub) ? { sub: b.sub } : null);
    if (!s) return Response.json({ error: "Najpierw dodaj alert." }, { status: 400 });
    try {
      await send(store, s.sub, { title: "Powiadomienia działają ✓", body: "Tak będą wyglądać alerty o nowych zmianach.", url: "/", tag: "test" });
      return Response.json({ ok: true });
    } catch (e) {
      return Response.json({ error: `Nie udało się wysłać (${e?.statusCode || "błąd sieci"}).` }, { status: 502 });
    }
  }
  return Response.json({ error: "Nieznana akcja" }, { status: 400 });
}
