// Facebook -> site sync. A reader on the owner's own computer (fb-sync/, Playwright with a logged-in profile)
// reads the group about once an hour and sends the posts to /api/fbingest, which ends up in ingestPosts().
import P from "./parse.cjs";
import { handle, applyFbStatus, reconcileFb, tidyFb, cleanFbName } from "../functions/entries.mjs";

const STATUS = "sync-status";
const env = (k) => globalThis.Netlify?.env.get(k) || process.env[k] || "";

const postId = (url = "") =>
  (url.match(/(?:posts|permalink)\/(\d+)/) || url.match(/story_fbid=(\d+)/) || url.match(/multi_permalinks=(\d+)/) || [])[1] ||
  url.replace(/[^a-z0-9]/gi, "").slice(-40);

const warsawDay = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(d);
const lc = (x) => String(x || "").toLowerCase();
// the post itself (usually edited) or the author says it is done
const DONE_RE = /nieaktualn|nie ?aktualn|zaj[eę]t[eay]|oddan[ey]|za[lł]atwion|ju[zż] (?:mam|znalaz|nie potrzeb)|znalaz[lł](?:em|am|a|) (?:zast|kogo|osob)|edit:? ?(?:zaj|nieakt|ju[zż])/;
// someone else's short comment claiming the shift
// someone takes back what they claimed; "oba/obie/wszystkie" = every shift of the post
const RETRACT_RE = /jednak (?:nie|ju[zż] nie)|nie dam rady|nie mog[eę] ju[zż]|ju[zż] nie mog[eę]|wycofuj|odpuszczam|rezygnuj|zwalniam|anuluj/;
const ALL_RE = /\b(?:oba|obie|obydwa|wszystkie|wszystko|ca[lł]o[sś][cć]|komplet)\b/;
const TAKE_RE = /^\s*(?:@\S+\s+)?(?:bior[eę]|wezm[eę]|przyjm[eę]|moje|ja(?![a-ząćęłńóśźż])|ch[eę]tnie|ch[eę]tny|ch[eę]tna|mog[eę](?: wzi[aą][cć])?|poprosz[eę]|dawaj|chc[eę]|reflektuj[eę]|jestem ch[eę]tn)/;

// Facebook posts (from the reader) -> site entries, same rules as the hand import.
// Posts are read relative to the day they were written ("jutro" in yesterday's post = today).
export function toItems(posts, today = P.warsawToday()) {
  const out = [], updates = [];
  for (let p of posts) {
    const name = String(p?.user?.name || p?.authorName || p?.author?.name || p?.userName || "").trim().replace(/\s*[·•|]\s*(follow|following|obserwuj|obserwujesz|join|dołącz)\s*$/i, "");
    const text = String(p?.text || p?.message || p?.postText || p?.content || "").trim();
    p = { ...p, url: p.url || p.postUrl || p.permalink || p.link || "", time: p.time || p.date || p.timestamp || p.createdAt || "" };
    if (!name || !text) continue;
    const id = postId(p.url || p.postUrl || "");
    const t = p.time ? new Date(p.time) : null;
    const postDay = t && !isNaN(t) ? warsawDay(t) : today;
    const srcUrl = /^https:\/\/(?:www\.|m\.)?facebook\.com\//.test(p.url || "") ? p.url : "";
    const ents = P.parsePost(text, postDay).map((e, i) => ({ e, sid: `fb:${id}:${i}` })).filter(({ e }) => e.pool && e.date >= today);
    for (const { e, sid } of ents) {
      out.push({
        type: e.type, date: e.date, pool: e.pool, shift: e.shift || "", toShift: e.toShift || "", name,
        note: e.poolGuess ? "Basen nie podany w poście – sprawdź post." : (e.note || "").slice(0, 200),
        ...(e.premia ? { premia: true, premiaText: e.premiaText || "" } : {}),
        ...(e.pilne ? { pilne: true } : {}),
        ...(e.kierownik ? { kierownik: e.kierownik } : {}),
        sourceId: sid, srcUrl, srcText: text.slice(0, 600), fbId: String(p?.user?.id || p?.authorId || ""),
        ...(t && !isNaN(t) ? { postedAt: t.toISOString() } : {}),
      });
    }
    // is it already taken? (edited post, author's comment, or someone's "biorę")
    if (!ents.length) continue;
    const comments = (Array.isArray(p.comments) ? p.comments : [])
      .map((c) => ({ authorName: String(c?.authorName || c?.author?.name || c?.user?.name || c?.name || "").trim(), text: String(c?.text || c?.message || "") }))
      .filter((c) => c.text);
    const authorSaysDone = DONE_RE.test(lc(text)) || comments.some((c) => c.authorName === name && DONE_RE.test(lc(c.text)));
    if (authorSaysDone) { for (const { sid } of ents) updates.push({ sourceId: sid, takenBy: "", kind: "author" }); continue; }
    const takers = new Map(); // sourceId -> who claimed it (in the order of the comments; the first claim wins)
    for (const c of comments) {
      if (!c.authorName || c.authorName === name || c.text.length > 120) continue;
      const tx = lc(c.text);
      if (RETRACT_RE.test(tx)) { for (const [sid, who] of takers) if (who === c.authorName) takers.delete(sid); continue; }
      if (tx.includes("?") || !TAKE_RE.test(tx)) continue; // a question ("czy aktualne?", "mogę wziąć?") is not a claim
      const dm = [...tx.matchAll(/\b(\d{1,2})[./](\d{1,2})\b/g)].map((m) => `${+m[1]}.${+m[2]}`);
      for (const { e, sid } of ents) {
        if (e.type === "przyjme") continue; // an offer under "przyjmę" is not a done deal
        const d = `${+e.date.slice(8, 10)}.${+e.date.slice(5, 7)}`;
        if ((ALL_RE.test(tx) || (dm.length ? dm.includes(d) : ents.length === 1)) && !takers.has(sid)) takers.set(sid, c.authorName);
      }
    }
    for (const [sid, who] of takers) updates.push({ sourceId: sid, takenBy: who, kind: "comment" });
  }
  out.updates = updates;
  return out;
}

// Posts read by the local reader (Playwright on Wojtek's computer) -> entries, taken marks, deleted posts.
// posts: [{ user:{name,id}, text, time(ISO), url, comments:[{authorName,text}] }]
// since: ISO time the reader looked back to (the feed is read newest first, so every post newer than this was seen)
export async function ingestPosts(store, posts, { since = "", nextInMin = 60 } = {}) {
  const status = (await store.get(STATUS, { type: "json" })) || {};
  const now = new Date();
  const res = { ...status, source: "local", checkedAt: now.toISOString() };
  posts = (Array.isArray(posts) ? posts : []).filter((p) => p && typeof p === "object").slice(0, 120);
  if (!posts.length) {
    res.error = "Nie widzę żadnych postów – prawdopodobnie Facebook wylogował skrypt.";
    await store.setJSON(STATUS, res);
    return res;
  }
  const all = toItems(posts);
  const takenNow = new Set(all.updates.map((u) => u.sourceId));
  const items = all.filter((x) => !takenNow.has(x.sourceId)); // already taken on Facebook: not worth adding or alerting
  items.updates = all.updates;
  let added = 0;
  for (let i = 0; i < items.length; i += 200) {
    const r = await handle(new Request("http://x/api/entries", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ingest-key": env("INGEST_KEY") },
      body: JSON.stringify({ items: items.slice(i, i + 200) }),
    }), store);
    const j = await r.json().catch(() => ({}));
    added += j.ids?.length || 0;
  }
  const marked = await applyFbStatus(store, items.updates || []);
  const tidy = await tidyFb(store).catch(() => ({ renamed: 0, dropped: 0 }));
  // keep entries in step with the group: deleted / edited posts, withdrawn "biorę" comments.
  // Only trust a look-back that is recent and at least a few posts deep.
  let removed = 0, blocked = 0, edited = 0, reopened = 0;
  const sinceMs = Date.parse(since);
  if (posts.length >= 3 && sinceMs && now - sinceMs < 21 * 864e5) {
    const ok = (p) => (p.url ? postId(p.url) : "");
    const r = await reconcileFb(store, {
      since,
      seenIds: new Set(posts.map(ok).filter(Boolean)),
      fullPosts: new Set(posts.filter((p) => p.textFull === true && p.user?.name && p.text).map(ok).filter(Boolean)),
      commentPosts: new Set(posts.filter((p) => p.textFull === true && p.commentsOk === true).map(ok).filter(Boolean)),
      liveItems: new Map(all.map((x) => [x.sourceId, x])),
      takenSids: new Set(all.updates.map((u) => u.sourceId)),
    });
    removed = r.removed || 0; blocked = r.blocked || 0; edited = r.edited || 0; reopened = r.reopened || 0;
  }
  const times = posts.map((p) => new Date(p?.time || 0).getTime()).filter((x) => x > 0);
  const newest = times.length ? Math.max(...times) : 0;
  Object.assign(res, {
    syncedAt: now.toISOString(), localAt: now.toISOString(), nextAt: new Date(now.getTime() + nextInMin * 6e4).toISOString(),
    posts: posts.length, added, marked: typeof marked === "number" ? marked : 0, removed, blocked, edited, reopened,
    error: blocked ? `Pominięto usuwanie ${blocked} wpisów (zbyt dużo naraz – sprawdź czy odczyt grupy jest pełny).` : "",
    ...(newest ? { lastPostAt: new Date(newest).toISOString() } : {}),
  });
  await store.setJSON(STATUS, res);
  return res;
}

// the script could not read the group (logged out, Facebook layout changed…): show it, keep the last good time
export async function reportLocalFailure(store, message, nextInMin = 60) {
  const status = (await store.get(STATUS, { type: "json" })) || {};
  const now = new Date();
  const res = { ...status, source: "local", checkedAt: now.toISOString(), error: String(message || "Błąd odczytu grupy").slice(0, 200),
    nextAt: new Date(now.getTime() + nextInMin * 6e4).toISOString() };
  await store.setJSON(STATUS, res);
  return res;
}
