import { getStore } from "@netlify/blobs";
import { pushApi } from "../lib/push.mjs";
export default (req) => pushApi(req, getStore({ name: "swaps", consistency: "strong" }));
export const config = { path: "/api/push" };
