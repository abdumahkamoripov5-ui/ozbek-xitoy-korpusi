"use strict";
/** PATCH /api/admin/pairs/:id — admin edits pair CONTENT (any status).
 *  Body: {zh, uz, pinyin?, domain, hsk?, source, license?} (same validation
 *  as POST /api/pairs). Only the allow-listed content columns are patched:
 *  status / submitted_by / reviewed_* sent by the client are ignored, so an
 *  edit can never approve, reassign or forge a review. zh_seg is recomputed
 *  here; zh_norm/uz_norm/pinyin_norm are recomputed by the DB trigger.
 *  A zh_norm colliding with ANOTHER pending/approved row -> 409. */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { supaFetch, qs, requireAdmin, mapPair } = require("../supabase");
const { SELECT } = require("../search");
const { parsePairId, validatePairInput, normalizeZh } = require("../validate");
const { segment, sentenceHsk, makePinyin } = require("../segment");

module.exports = handler(["PATCH"], async (req, res) => {
  const { user } = await requireAdmin(req);
  const id = parsePairId(req.query && req.query.id);
  const v = validatePairInput(await readJsonBody(req));
  const zhNorm = normalizeZh(v.zh);

  const cur = await supaFetch(
    `/rest/v1/pairs${qs([["select", "id"], ["id", `eq.${id}`], ["limit", 1]])}`,
    { service: true },
  );
  if (!cur.ok) throw new ApiError(502, "Yozuvni olib bo‘lmadi");
  if (!Array.isArray(cur.data) || !cur.data.length) {
    sendJson(res, 404, { ok: false, error: "Yozuv topilmadi" });
    return;
  }

  const dup = await supaFetch(
    `/rest/v1/pairs${qs([
      ["select", "id"], ["zh_norm", `eq.${zhNorm}`], ["id", `neq.${id}`],
      ["or", "(status.eq.pending,status.eq.approved)"], ["limit", 1],
    ])}`,
    { service: true },
  );
  if (!dup.ok) throw new ApiError(502, "Takrorni tekshirib bo‘lmadi");
  if (Array.isArray(dup.data) && dup.data.length) {
    sendJson(res, 409, { ok: false, error: "Bunday gap korpusda yoki navbatda allaqachon bor", code: "23505" });
    return;
  }

  const pin = v.pinyin || makePinyin(v.zh);
  if (pin.length > 500) throw new ApiError(400, "Gap juda uzun: pinyin 500 belgidan oshdi (gapni qisqartiring)");
  const patch = {
    zh: v.zh,
    zh_seg: segment(v.zh),
    pinyin: pin,
    uz: v.uz,
    hsk: v.hsk !== null ? v.hsk : sentenceHsk(v.zh),
    domain: v.domain,
    source: v.source,
    license: v.license,
  };
  const upd = await supaFetch(`/rest/v1/pairs${qs([["select", SELECT], ["id", `eq.${id}`]])}`, {
    method: "PATCH", service: true, body: patch, prefer: "return=representation",
  });
  if (!upd.ok) {
    if (upd.status === 409 || (upd.data && upd.data.code === "23505")) {
      sendJson(res, 409, { ok: false, error: "Bunday gap korpusda yoki navbatda allaqachon bor", code: "23505" });
      return;
    }
    throw new ApiError(502, "Yozuvni yangilab bo‘lmadi");
  }
  try {
    await supaFetch("/rest/v1/audit_logs", {
      method: "POST", service: true,
      body: { actor_id: user.id, action: "pair.edited", pair_id: id, metadata: {} },
    });
  } catch { /* audit enum may predate the audit-actions migration; edit itself succeeded */ }
  const row = Array.isArray(upd.data) ? upd.data[0] : upd.data;
  sendJson(res, 200, { ok: true, pair: row ? mapPair(row) : undefined });
}, {
  rateLimit: { bucket: "admin-write", limit: 120 },
});
