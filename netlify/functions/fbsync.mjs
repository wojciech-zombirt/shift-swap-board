// GET /api/sync                  -> public freshness info (for the pill + footer)
// GET /api/sync?key=ADMIN&mark=1 -> set freshness to now (group read by hand)
import { getStore } from "@netlify/blobs";
export default async (req) => {
  const store = getStore({ name: "swaps", consistency: "strong" });
  const u = new URL(req.url);
  const admin = Netlify.env.get("ADMIN_KEY");
  if (admin && u.searchParams.get("key") === admin && u.searchParams.get("mark") === "1") {
    const st = (await store.get("sync-status", { type: "json" })) || {};
    st.syncedAt = new Date().toISOString();
    await store.setJSON("sync-status", st);
    return Response.json({ ok: true, syncedAt: st.syncedAt });
  }
  const s = (await store.get("sync-status", { type: "json" })) || {};
  return Response.json({ enabled: !!s.syncedAt, syncedAt: s.syncedAt || null, ok: !s.error, local: true },
    { headers: { "Cache-Control": "no-store" } });
};
export const config = { path: "/api/sync" };
