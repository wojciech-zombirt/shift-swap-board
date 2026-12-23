// POST /api/fbingest  (header x-ingest-key)
// The reader on Wojtek's computer sends the posts it read from the Facebook group.
//   { posts:[{user:{name,id}, text, time, url, comments:[{authorName,text}]}], since:ISO, nextInMin:30 }
//   { fail:"message" }   -> the reader could not read the group (shows in the sync pill / admin)
import { getStore } from "@netlify/blobs";
import { ingestPosts, reportLocalFailure } from "../lib/sync.mjs";
export default async (req) => {
  if (req.method !== "POST") return Response.json({ error: "POST only" }, { status: 405 });
  const key = Netlify.env.get("INGEST_KEY");
  if (!key || req.headers.get("x-ingest-key") !== key) return Response.json({ error: "forbidden" }, { status: 403 });
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: "bad json" }, { status: 400 }); }
  const store = getStore({ name: "swaps", consistency: "strong" });
  const next = Math.min(120, Math.max(5, Number(body?.nextInMin) || 60));
  const out = body?.fail ? await reportLocalFailure(store, body.fail, next) : await ingestPosts(store, body?.posts, { since: body?.since, nextInMin: next });
  return Response.json({ ok: !out.error, posts: out.posts, added: out.added, marked: out.marked, removed: out.removed, edited: out.edited, reopened: out.reopened, blocked: out.blocked, error: out.error || "" });
};
export const config = { path: "/api/fbingest" };
