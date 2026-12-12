"use strict";
/** Favorite collections (named bookmark folders).
 *  GET    /api/collections          -> caller's collections with counts
 *  POST   /api/collections {name}   -> create (409 on duplicate name)
 *  DELETE /api/collections?id=<id>  -> delete own collection (favorites keep
 *                                      their collection-name snapshot)
 *  Dormant (503 TABLE_MISSING) until supabase/migrations/20261212_favorites.sql
 *  is applied; the frontend falls back to localStorage meanwhile. */
const { handler, sendJson, readJsonBody, ApiError, firstParam } = require("../http");
const { requireUser, supaFetch, qs } = require("../supabase");
const { cleanText, parsePairId } = require("../validate");

function tableMissing(res, r) {
  if (!r.ok && (r.status === 404 || r.status === 400)) {
    sendJson(res, 503, { ok: false, error: "To‘plamlar jadvali mavjud emas (migration qo'llanmagan)", code: "TABLE_MISSING" });
    return true;
  }
  return false;
}

module.exports = handler(["GET", "POST", "DELETE"], async (req, res) => {
  const { user, token } = await requireUser(req);
  if (req.method === "GET") {
    const cols = await supaFetch(
      `/rest/v1/collections${qs([["select", "*"], ["user_id", `eq.${user.id}`], ["order", "created_at.asc"]])}`,
      { token });
    if (tableMissing(res, cols)) return;
    if (!cols.ok) throw new ApiError(502, "To‘plamlarni olib bo‘lmadi");
    const favs = await supaFetch(
      `/rest/v1/favorites${qs([["select", "collection"], ["user_id", `eq.${user.id}`]])}`, { token });
    const counts = new Map();
    if (favs.ok && Array.isArray(favs.data)) {
      for (const f of favs.data) counts.set(f.collection || "", (counts.get(f.collection || "") || 0) + 1);
    }
    const rows = (Array.isArray(cols.data) ? cols.data : []).map(c => ({ ...c, count: counts.get(c.name) || 0 }));
    sendJson(res, 200, { ok: true, collections: rows });
    return;
  }
  if (req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Ma’lumot yuborilmadi");
    const name = cleanText(body.name, "To‘plam nomi", { max: 80 });
    const ins = await supaFetch("/rest/v1/collections", {
      method: "POST", token, body: { user_id: user.id, name }, prefer: "return=representation",
    });
    if (tableMissing(res, ins)) return;
    if (!ins.ok) {
      if (ins.status === 409 || (ins.data && ins.data.code === "23505")) {
        throw new ApiError(409, "Bunday nomli to‘plam allaqachon bor");
      }
      throw new ApiError(502, "To‘plam yaratib bo‘lmadi");
    }
    sendJson(res, 201, { ok: true, collection: Array.isArray(ins.data) ? ins.data[0] : ins.data });
    return;
  }
  const id = parsePairId(firstParam(req.query && req.query.id));
  const del = await supaFetch(
    `/rest/v1/collections${qs([["id", `eq.${id}`], ["user_id", `eq.${user.id}`]])}`,
    { method: "DELETE", token });
  if (tableMissing(res, del)) return;
  if (!del.ok) throw new ApiError(502, "O‘chirib bo‘lmadi");
  sendJson(res, 200, { ok: true });
}, { rateLimit: { bucket: "collections", limit: 60 } });
