import { getStore } from "@netlify/blobs";
import { notifyNew } from "../lib/push.mjs";

const KEY = "entries";
const MAX_ENTRIES = 1500;
const MAX_PER_TOKEN = 80;
const MAX_PER_IP = 150;
const MAX_DAYS = 180;
const TYPES = ["przyjme", "oddam", "zamienie"];
const POOLS = ["fala", "zatoka", "styrska"];
const KIER = ["tak", "lub-bez", "tylko-funkcja"];

const warsawToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(new Date());
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const err = (msg, status = 400) => Response.json({ error: msg }, { status });
const env = (k) => globalThis.Netlify?.env.get(k) || "";
const validToken = (t) => (typeof t === "string" && t.length >= 16 ? t.slice(0, 80) : null);
const dm = (iso) => `${+iso.slice(8, 10)}.${+iso.slice(5, 7)}`;
// names compared loosely: case, spaces and Polish letters ("Michał" = "michal")
export const normName = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/gi, "l").toLowerCase().replace(/\s+/g, " ").trim();
// Facebook entries removed on the site: remembered so the sync never brings them back
const REMOVED = "removed-src";
async function rememberRemoved(store, sids) {
  sids = sids.filter(Boolean); if (!sids.length) return;
  try {
    const cur = (await store.get(REMOVED, { type: "json" })) || [];
    await store.setJSON(REMOVED, [...new Set([...sids, ...cur])].slice(0, 1000));
  } catch {}
}
const dupKey = (e) => [e.type, e.date, e.pool, e.shift || "", e.toShift || "", String(e.name).toLowerCase()].join("|");

// returns { entry } or { error }
function validate(it, today) {
  const type = TYPES.includes(it?.type) ? it.type : null;
  const pool = POOLS.includes(it?.pool) ? it.pool : null;
  const name = clean(it?.name, 60);
  if (!type || !pool || !name) return { error: "Brakuje danych (typ, basen albo imię i nazwisko)." };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(it?.date) ? it.date : null;
  const t = date ? new Date(`${date}T00:00:00Z`) : null;
  if (!date || isNaN(t) || t.toISOString().slice(0, 10) !== date) return { error: "Nieprawidłowa data." }; // e.g. 2026-02-31
  const days = (t - new Date(`${today}T00:00:00Z`)) / 864e5;
  if (days < 0) return { error: `Data ${dm(date)} już minęła.` };
  if (days > MAX_DAYS) return { error: `Data ${dm(date)} jest za daleko — można dodawać najwyżej ${MAX_DAYS} dni naprzód.` };
  return {
    entry: {
      id: crypto.randomUUID().replace(/-/g, "").slice(0, 12),
      type, pool, date, name,
      shift: clean(it.shift, 30),
      toShift: type === "zamienie" ? clean(it.toShift, 30) : "",
      contact: clean(it.contact, 80),
      note: clean(it.note, 200),
      // premia: amount only as the author wrote it (never computed); empty text = "PREMIA"
      ...(it.premia === true ? { premia: true, premiaText: clean(it.premiaText, 20) } : {}),
      ...(it.pilne === true ? { pilne: true } : {}),
      ...(KIER.includes(it.kierownik) ? { kierownik: it.kierownik } : {}),
      created: new Date().toISOString(),
      ...(it.sourceId ? { sourceId: clean(it.sourceId, 120) } : {}),
      ...(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(it.postedAt || "") ? { postedAt: it.postedAt } : {}),
      // imported from Facebook: link + original text of the post
      ...(/^https:\/\/(?:www\.|m\.)?facebook\.com\//.test(it.srcUrl || "") ? { srcUrl: String(it.srcUrl).slice(0, 300) } : {}),
      ...(/^\d{5,20}$/.test(String(it.fbId || "")) ? { fbId: String(it.fbId) } : {}),
      ...(it.srcText ? { srcText: String(it.srcText).replace(/[\u0000-\u0008\u000b-\u001f<>]/g, " ").slice(0, 600) } : {}),
    },
  };
}

// never expose tokens or IPs; tell the caller which entries are theirs
const publicView = (list, tok) => list.map(({ token, takerToken, sourceId, ip, staleToken, miss, ...e }) => ({
  ...e, own: !!tok && token === tok, imp: token === "ingest", took: !!tok && !!takerToken && takerToken === tok,
}));

// Read-modify-write with optimistic locking, so simultaneous requests never overwrite each other.
// fn(list) returns { response } (no write) or { list, response } (write list, then respond).
export async function mutate(store, fn) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const cur = await store.getWithMetadata(KEY, { type: "json" });
    const today = warsawToday();
    const list = (cur?.data ?? []).filter((e) => e.date >= today); // past shifts drop off
    const out = await fn(list, today, cur?.data ?? []);
    if (!out.list) return out.response;
    const res = await store.setJSON(KEY, out.list, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
    if (res.modified) return out.response;
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 120));
  }
  return err("Serwer jest zajęty, spróbuj ponownie.", 503);
}

export async function handle(req, store, context = {}) {
  const ip = String(context.ip || req.headers.get("x-nf-client-connection-ip") || "").slice(0, 64);

  if (req.method === "GET") {
    const cur = await store.get(KEY, { type: "json" });
    const today = warsawToday();
    const tok = validToken(req.headers.get("x-token"));
    return Response.json(publicView((cur ?? []).filter((e) => e.date >= today), tok), {
      headers: { "Cache-Control": "no-store" },
    });
  }

  let body;
  try { body = await req.json(); } catch { return err("Niepoprawne dane"); }
  const token = validToken(body?.token);
  const adminKey = env("ADMIN_KEY");
  const isAdmin = !!adminKey && typeof body?.admin === "string" && body.admin === adminKey;

  if (req.method === "PATCH" && body?.action === "whoami") return Response.json({ admin: isAdmin });

  if (req.method === "POST") {
    const ingestKey = env("INGEST_KEY");
    const ingest = !!ingestKey && req.headers.get("x-ingest-key") === ingestKey;
    let items = Array.isArray(body?.items) ? body.items : [];
    if (items.length < 1 || items.length > (ingest ? 200 : 20)) return err("Od 1 do 20 wpisów naraz");
    if (!ingest) items = items.map(({ sourceId, srcUrl, srcText, fbId, postedAt, ...it }) => it);
    if (!ingest && !token) return err("Brak identyfikatora urządzenia. Odśwież stronę.");
    const owner = ingest ? "ingest" : token;

    let saved = [];
    const removed = ingest ? ((await store.get(REMOVED, { type: "json" }).catch(() => null)) || []) : [];
    const resp = await mutate(store, (list, today, all) => {
      saved = [];
      const seenSrc = new Set([...all.map((e) => e.sourceId).filter(Boolean), ...removed]);
      const seenKey = new Set((ingest ? list : list.filter((e) => !e.takenBy)).map(dupKey)); // import: also skip what is already taken
      const created = [];
      let skipped = 0, patched = 0;
      for (const it of items) {
        if (ingest) {
          const sid = it?.sourceId ? clean(it.sourceId, 120) : "";
          if (sid && seenSrc.has(sid)) {
            // already imported: fill in the author's Facebook id if it was missing (older imports)
            const ex = list.find((x) => x.sourceId === sid);
            if (ex && !ex.fbId && /^\d{5,20}$/.test(String(it.fbId || ""))) { ex.fbId = String(it.fbId); patched++; }
            if (ex && !ex.postedAt && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(it.postedAt || "")) { ex.postedAt = it.postedAt; patched++; }
            skipped++; continue;
          }
          if (!sid) { skipped++; continue; }
          seenSrc.add(sid); // dedupe within the same batch too
        }
        const v = validate(it, today);
        if (v.error) { if (ingest) { skipped++; continue; } return { response: err(v.error) }; }
        const k = dupKey(v.entry);
        if (seenKey.has(k)) { skipped++; continue; } // same entry already on the roster (or twice in this batch)
        seenKey.add(k);
        created.push({ ...v.entry, token: owner, ...(ip && !ingest ? { ip } : {}) });
      }
      if (!created.length) return patched ? { list, response: Response.json({ ids: [], skipped, patched }) } : { response: Response.json({ ids: [], skipped }) };
      if (!ingest && !isAdmin) {
        if (list.filter((e) => e.token === owner).length + created.length > MAX_PER_TOKEN)
          return { response: err(`Masz już za dużo aktywnych wpisów (limit ${MAX_PER_TOKEN}). Usuń nieaktualne.`, 429) };
        if (ip && list.filter((e) => e.ip === ip).length + created.length > MAX_PER_IP)
          return { response: err("Z tej sieci dodano już za dużo wpisów. Spróbuj później.", 429) };
      }
      if (list.length + created.length > MAX_ENTRIES) return { response: err("Za dużo wpisów", 429) };
      saved = created;
      return { list: [...list, ...created], response: Response.json({ ids: created.map((e) => e.id), skipped }) };
    });
    // alert devices whose filter matches (never block or fail the add because of it)
    if (resp.ok && saved.length) await notifyNew(store, saved).catch(() => {});
    // a post pasted from the group = the group was just checked by hand -> freshness pill shows "just now"
    if (resp.ok && saved.length && body?.pasted) {
      try {
        const st = (await store.get("sync-status", { type: "json" })) || {};
        await store.setJSON("sync-status", { ...st, syncedAt: new Date().toISOString() });
      } catch {}
    }
    return resp;
  }

  if (req.method === "PATCH") {
    if (!token && !isAdmin) return err("Brak identyfikatora urządzenia. Odśwież stronę.");
    const name = clean(body?.name, 60);
    return mutate(store, (list) => {
      const e = list.find((x) => x.id === body?.id);
      if (!e) return { response: err("Tego wpisu już nie ma.", 404) };
      if (body.action === "take") {
        if (e.takenBy) {
          if (token && e.takerToken === token) return { response: Response.json({ ok: true }) }; // retry
          return { response: err(`Już zajęte przez: ${e.takenBy}`, 409) };
        }
        if (token === e.token) return { response: err("To Twój własny wpis.") };
        if (!name) return { response: err("Podaj imię i nazwisko.") };
        Object.assign(e, { takenBy: name, takenAt: new Date().toISOString(), takerToken: token }); delete e.fb; delete e.fbKind;
      } else if (body.action === "resolve") {
        // owner marks the entry as arranged elsewhere (e.g. on Facebook)
        if (!isAdmin && token !== e.token) return { response: err("Tylko autor wpisu może go oznaczyć jako załatwiony.", 403) };
        if (e.takenBy) return { response: err(`Już zajęte przez: ${e.takenBy}`, 409) };
        Object.assign(e, { takenBy: name || "ustalone poza stroną", takenAt: new Date().toISOString(), resolved: true });
        delete e.takerToken; delete e.fb; delete e.fbKind;
      } else if (body.action === "untake") {
        if (!e.takenBy) return { response: Response.json({ ok: true }) };
        if (!isAdmin && token !== e.takerToken && token !== e.token) return { response: err("Nie możesz tego cofnąć.", 403) };
        delete e.takenBy; delete e.takenAt; delete e.takerToken; delete e.resolved; delete e.fb; delete e.fbKind;
      } else if (body.action === "stale") {
        // anyone can say "this is no longer valid" with one tap (no name); anyone can undo it
        if (e.takenBy) return { response: Response.json({ ok: true }) };
        Object.assign(e, { takenBy: "zgłoszone jako nieaktualne", takenAt: new Date().toISOString(), resolved: true, stale: true, staleToken: token || "admin" }); delete e.fb; delete e.fbKind;
      } else if (body.action === "unstale") {
        if (!e.stale) return { response: Response.json({ ok: true }) };
        delete e.takenBy; delete e.takenAt; delete e.resolved; delete e.stale; delete e.staleToken;
      } else return { response: err("Nieznana akcja") };
      return { list, response: Response.json({ ok: true }) };
    });
  }

  if (req.method === "DELETE") {
    let gone = [];
    const resp = await mutate(store, (list) => {
      gone = [];
      const e = list.find((x) => x.id === body?.id);
      if (body?.all || body?.countAll) {
        // admin: remove every entry by this entry's author
        if (!isAdmin) return { response: err("Tylko administrator może to zrobić.", 403) };
        if (!e) return { response: Response.json({ ok: true, removed: 0 }) };
        // same device AND same name (one phone may paste posts of many people); ingested entries: by name
        const nm = e.name.toLowerCase();
        const same = e.token === "ingest"
          ? (x) => x.token === "ingest" && x.name.toLowerCase() === nm
          : (x) => x.token === e.token && x.name.toLowerCase() === nm;
        if (body.countAll) return { response: Response.json({ count: list.filter(same).length, ingest: e.token === "ingest" }) }; // dry run for the confirm text
        const rest = list.filter((x) => !same(x));
        gone = list.filter(same).map((x) => x.sourceId);
        return { list: rest, response: Response.json({ ok: true, removed: list.length - rest.length }) };
      }
      if (!e) return { response: Response.json({ ok: true }) };
      // a Facebook entry: its author may remove it by the name they use on the site (= name on Facebook)
      const fbAuthor = e.token === "ingest" && normName(body?.name).includes(" ") && normName(body?.name) === normName(e.name);
      if (!isAdmin && !fbAuthor && (!token || token !== e.token)) return { response: err("Możesz usuwać tylko swoje wpisy.", 403) };
      gone = [e.sourceId];
      return { list: list.filter((x) => x.id !== body.id), response: Response.json({ ok: true }) };
    });
    if (resp.ok) await rememberRemoved(store, gone);
    return resp;
  }

  return err("Metoda niedozwolona", 405);
}

// strips Facebook UI leftovers from author names ("Jan Kowalski · Follow") and drops open duplicates of entries that already exist
const FB_NAME_TAIL = /\s*[·•|]\s*(follow|following|obserwuj|obserwujesz|join|dołącz)\s*$/i;
export const cleanFbName = (n) => String(n || "").replace(FB_NAME_TAIL, "").trim();
export async function tidyFb(store) {
  let renamed = 0, dropped = 0, gone = [];
  await mutate(store, (list) => {
    renamed = 0; dropped = 0; gone = [];
    for (const e of list) if (e.token === "ingest" && FB_NAME_TAIL.test(e.name || "")) { e.name = cleanFbName(e.name); renamed++; }
    const seen = new Map();
    const out = [];
    for (const e of [...list].sort((a, b) => (a.created || "").localeCompare(b.created || ""))) {
      const k = dupKey(e), prev = seen.get(k);
      if (prev && e.token === "ingest" && !e.takenBy && /^fb:/.test(e.sourceId || "")) { dropped++; gone.push(e.sourceId); continue; }
      if (!prev) seen.set(k, e);
      out.push(e);
    }
    if (!renamed && !dropped) return { response: Response.json({ ok: true }) };
    const keep = new Set(out.map((e) => e.id));
    return { list: list.filter((e) => keep.has(e.id)), response: Response.json({ ok: true }) };
  });
  await rememberRemoved(store, gone);
  return { renamed, dropped };
}

// Facebook says an imported entry is taken (comment "biorę") or no longer valid (post edited "nieaktualne").
// Only fills in entries nobody has marked yet; never overrides what people did on the site.
export function applyFbStatus(store, updates) {
  if (!updates.length) return Promise.resolve(0);
  return mutate(store, (list) => {
    let n = 0;
    for (const u of updates) {
      const e = list.find((x) => x.sourceId === u.sourceId);
      if (!e || e.takenBy) continue;
      Object.assign(e, { takenBy: clean(u.takenBy, 60) || "ustalone na Facebooku", takenAt: new Date().toISOString(), resolved: true, fb: true, fbKind: u.kind === "comment" ? "comment" : "author" });
      n++;
    }
    return n ? { list, response: n } : { response: 0 };
  });
}

// Keep imported entries in step with the Facebook group (called after every read of the group):
//  - post deleted            -> its entries are removed
//  - post edited             -> shift lines removed from the post: entries removed; date/hour/pool changed: entries updated
//  - "biorę" comment deleted or taken back, or the author's "zajęte" removed -> the entry is free again
// Only entries imported from Facebook (token "ingest") are touched, never ones people added on the site and
// never ones people marked by hand. Mass deletions (broken read) are refused instead of wiping the roster.
// o: { since, seenIds, fullPosts, commentPosts, liveItems: Map(sourceId -> item), takenSids }
const EDIT_FIELDS = [["type", 12], ["date", 10], ["pool", 12], ["shift", 30], ["toShift", 30], ["note", 200]];
export function reconcileFb(store, o, { maxAbs = 6, maxShare = 0.3 } = {}) {
  const from = Date.parse(o.since);
  if (!o.seenIds?.size) return Promise.resolve({ removed: 0, edited: 0, reopened: 0 });
  return mutate(store, (list) => {
    const pidOf = (e) => (e.sourceId || "").split(":")[1];
    const cand = list.filter((e) => e.token === "ingest" && /^fb:/.test(e.sourceId || ""));
    const gone = [];
    for (const e of cand) {
      const pid = pidOf(e);
      if (!o.seenIds.has(pid)) {
        // entries imported before postedAt existed: the post is at most ~12 h older than the import
        const t = Date.parse(e.postedAt || "") || Date.parse(e.created) - 12 * 36e5;
        if (from && t >= from) gone.push(e);
      } else if (o.fullPosts.has(pid) && !o.liveItems.has(e.sourceId)) gone.push(e);
    }
    if (gone.length > Math.max(maxAbs, Math.floor(cand.length * maxShare))) return { response: { removed: 0, edited: 0, reopened: 0, blocked: gone.length } };
    // two strikes: an entry goes only when its post is missing in two reads in a row (one glitchy read never deletes)
    const goneIds = new Set(gone.map((e) => e.id));
    let marks = 0;
    for (const e of cand) {
      if (goneIds.has(e.id)) { e.miss = (e.miss || 0) + 1; marks++; }
      else if (e.miss) { delete e.miss; marks++; }
    }
    const drop = new Set(gone.filter((e) => e.miss >= 2).map((e) => e.id));
    let edited = 0, reopened = 0;
    for (const e of list) {
      if (drop.has(e.id) || e.token !== "ingest" || !/^fb:/.test(e.sourceId || "")) continue;
      const pid = pidOf(e), it = o.liveItems.get(e.sourceId);
      // a comment that said "biorę" is gone / the author's "zajęte" was removed
      if (e.fb && e.takenBy && it && o.commentPosts.has(pid) && !o.takenSids.has(e.sourceId)) {
        delete e.takenBy; delete e.takenAt; delete e.takerToken; delete e.resolved; delete e.fb; delete e.fbKind; reopened++;
      }
      // the author edited the post (new day, hour, pool…) and nobody has taken it yet
      if (it && o.fullPosts.has(pid) && !e.takenBy) {
        let ch = false;
        for (const [k, n] of EDIT_FIELDS) { const v = clean(it[k], n); if (v !== (e[k] || "")) { e[k] = v; ch = true; } }
        for (const k of ["premia", "pilne"]) { if (!!it[k] !== !!e[k]) { if (it[k]) e[k] = true; else delete e[k]; ch = true; } }
        if ((it.premiaText || "") !== (e.premiaText || "")) { if (it.premiaText) e.premiaText = clean(it.premiaText, 20); else delete e.premiaText; ch = true; }
        if (ch) { e.srcText = String(it.srcText || "").slice(0, 600); edited++; }
      }
    }
    if (!drop.size && !edited && !reopened && !marks) return { response: { removed: 0, edited: 0, reopened: 0 } };
    return { list: list.filter((e) => !drop.has(e.id)), response: { removed: drop.size, pending: gone.length - drop.size, edited, reopened } };
  });
}

export default (req, context) => handle(req, getStore({ name: "swaps", consistency: "strong" }), context);

export const config = { path: "/api/entries" };
