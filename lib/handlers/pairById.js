"use strict";
/** GET /api/pairs/:id — one pair. Visibility is decided by RLS:
 *  anon/authenticated see approved rows, the submitter sees their own,
 *  admins see everything. Optional Bearer token is forwarded. */
const { handler, sendJson, ApiError } = require("../http");
const { supaFetch, qs, bearerToken, mapPair } = require("../supabase");
const { parsePairId } = require("../validate");
const { SELECT } = require("../search");

module.exports = handler(["GET"], async (req, res) => {
  const id = parsePairId(req.query && req.query.id);
  const token = bearerToken(req) || undefined;
  const r = await supaFetch(`/rest/v1/pairs${qs([["select", SELECT], ["id", `eq.${id}`], ["limit", 1]])}`, { token });
  if (!r.ok) throw new ApiError(502, "Ma’lumotni olib bo‘lmadi");
  if (!Array.isArray(r.data) || !r.data.length) {
    sendJson(res, 404, { ok: false, error: "Yozuv topilmadi" });
    return;
  }
  sendJson(res, 200, { ok: true, pair: mapPair(r.data[0]) });
});
