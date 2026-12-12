"use strict";
/** Favorites (user bookmarks) — synced storage when the favorites table
 *  exists (supabase/migrations/20261212_favorites.sql). Until that migration
 *  is applied the frontend transparently falls back to localStorage.
 *  GET    /api/favorites            -> caller's favorites with pair snapshots
 *  POST   /api/favorites {pair_id, collection?, note?}  (idempotent upsert)
 *  DELETE /api/favorites?id=<row id>
 */
const { handler, sendJson, readJsonBody, ApiError, firstParam } = require("../http");
const { requireUser, supaFetch, qs, mapPair } = require("../supabase");
const { cleanText, parsePairId } = require("../validate");
const { SELECT } = require("../search");

function tableMissing(res, r) {
  if (!r.ok && (r.status === 404 || r.status === 400)) {
    sendJson(res, 503, { ok: false, error: "Sevimlilar jadvali mavjud emas (migration qo'llanmagan)", code: "TABLE_MISSING" });
    return true;
  }
  return false;
}

async function listFavorites(req, res) {
  const { user, token } = await requireUser(req);
  const favs = await supaFetch(
    `/rest/v1/favorites${qs([["select", "*"], ["user_id", `eq.${user.id}`], ["order", "created_at.desc"]])}`,
    { token },
  );
  if (tableMissing(res, favs)) return;
  if (!favs.ok) throw new ApiError(502, "Sevimlilarni olib bo‘lmadi");
  const rows = Array.isArray(favs.data) ? favs.data : [];
  const pairIds = [...new Set(rows.map(f => f.pair_id))];
  let pairById = new Map();
  if (pairIds.length) {
    const pr = await supaFetch(
      `/rest/v1/pairs${qs([["select", SELECT], ["id", `in.(${pairIds.join(",")})`], ["limit", String(pairIds.length)]])}`,
      { token },
    );
    if (pr.ok && Array.isArray(pr.data)) pairById = new Map(pr.data.map(p => [p.id, mapPair(p)]));
  }
  sendJson(res, 200, {
    ok: true,
    favorites: rows.map(f => ({ ...f, pair: pairById.get(f.pair_id) || null })),
  });
}

async function createFavorite(req, res) {
  const { user, token } = await requireUser(req);
  const body = await readJsonBody(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Ma’lumot yuborilmadi");
  const pairId = parsePairId(body.pair_id);
  const collection = body.collection ? cleanText(body.collection, "To‘plam", { max: 80 }) : null;
  const note = body.note ? cleanText(body.note, "Eslatma", { max: 300 }) : null;
  const pairRes = await supaFetch(
    `/rest/v1/pairs${qs([["select", SELECT], ["id", `eq.${pairId}`], ["limit", 1]])}`, { token });
  if (!pairRes.ok) throw new ApiError(502, "Juftlikni tekshirib bo‘lmadi");
  if (!Array.isArray(pairRes.data) || !pairRes.data.length) throw new ApiError(404, "Juftlik topilmadi");
  const ins = await supaFetch("/rest/v1/favorites", {
    method: "POST", token,
    body: { user_id: user.id, pair_id: pairId, collection, note },
    prefer: "resolution=ignore-duplicates,return=representation",
  });
  if (tableMissing(res, ins)) return;
  if (!ins.ok) throw new ApiError(502, "Sevimlilarga qo‘shib bo‘lmadi");
  const row = Array.isArray(ins.data) ? ins.data[0] : ins.data;
  sendJson(res, 201, { ok: true, favorite: row || null, pair: mapPair(pairRes.data[0]) });
}

async function deleteFavorite(req, res) {
  const { user, token } = await requireUser(req);
  const id = parsePairId(firstParam(req.query && req.query.id));
  const del = await supaFetch(
    `/rest/v1/favorites${qs([["id", `eq.${id}`], ["user_id", `eq.${user.id}`]])}`,
    { method: "DELETE", token },
  );
  if (tableMissing(res, del)) return;
  if (!del.ok) throw new ApiError(502, "O‘chirib bo‘lmadi");
  sendJson(res, 200, { ok: true });
}

module.exports = handler(["GET", "POST", "DELETE"], async (req, res) => {
  if (req.method === "POST") return createFavorite(req, res);
  if (req.method === "DELETE") return deleteFavorite(req, res);
  return listFavorites(req, res);
}, { rateLimit: { bucket: "favorites", limit: 60 } });
