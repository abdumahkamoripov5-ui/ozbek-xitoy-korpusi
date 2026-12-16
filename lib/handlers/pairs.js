"use strict";
/** GET  /api/pairs?q=&whole=1&hsk=&checked=1&page=&limit=&sort=
 *       Public/anon search over APPROVED pairs only (RLS + status filter).
 *       Optional Bearer token is forwarded so RLS applies per-user.
 *  POST /api/pairs  {zh|text_x, uz|text_y, pinyin?, hsk?, source, license?}
 *       Authenticated submission -> status 'pending' (never visible in search
 *       until an admin approves). Duplicate zh_norm (pending/approved) -> 409.
 */
const { handler, sendJson, readJsonBody, ApiError, rateLimit } = require("../http");
const { supaFetch, qs, requireUser, bearerToken, mapPair } = require("../supabase");
const { validatePairInput, normalizeZh } = require("../validate");
const { segment, sentenceHsk, makePinyin } = require("../segment");
const { queryPairs } = require("../search");

async function createPair(req, res) {
  rateLimit(req, "pairs-write", 30);
  const { user, token } = await requireUser(req);
  const body = await readJsonBody(req);
  const v = validatePairInput(body);
  const zhNorm = normalizeZh(v.zh);

  // Duplicate check on the normalized form (DB unique index is the backstop).
  const dup = await supaFetch(
    `/rest/v1/pairs${qs([["select", "id,status"], ["zh_norm", `eq.${zhNorm}`], ["or", "(status.eq.pending,status.eq.approved)"]])}`,
    { token },
  );
  if (!dup.ok) throw new ApiError(502, "Takrorni tekshirib bo‘lmadi");
  if (Array.isArray(dup.data) && dup.data.length) {
    sendJson(res, 409, { ok: false, error: "Bunday gap korpusda yoki navbatda allaqachon bor", code: "23505" });
    return;
  }

  const pin = v.pinyin || makePinyin(v.zh);
  if (pin.length > 500) throw new ApiError(400, "Gap juda uzun: pinyin 500 belgidan oshdi (gapni qisqartiring)");
  const row = {
    zh: v.zh,
    zh_seg: segment(v.zh),
    pinyin: pin,
    uz: v.uz,
    hsk: v.hsk !== null ? v.hsk : sentenceHsk(v.zh),
    source: v.source,
    license: v.license,
    status: "pending",
    submitted_by: user.id, // always from the verified JWT, never from the body
  };
  const ins = await supaFetch("/rest/v1/pairs", {
    method: "POST", token, body: row, prefer: "return=representation",
  });
  if (!ins.ok) {
    if (ins.status === 409 || (ins.data && ins.data.code === "23505")) {
      sendJson(res, 409, { ok: false, error: "Bunday gap korpusda yoki navbatda allaqachon bor", code: "23505" });
      return;
    }
    throw new ApiError(502, "Gapni saqlab bo‘lmadi");
  }
  const created = Array.isArray(ins.data) ? ins.data[0] : ins.data;
  sendJson(res, 202, { ok: true, status: "pending", pair: created ? mapPair(created) : row });
}

module.exports = handler(["GET", "POST"], async (req, res) => {
  if (req.method === "POST") return createPair(req, res);
  rateLimit(req, "pairs-read", 120);
  const token = bearerToken(req) || undefined;
  const out = await queryPairs(req, { token, statuses: ["approved"] });
  // Anonymous search only sees approved pairs, so the CDN may keep it briefly;
  // per-user (token) results stay private and uncached.
  const cache = token ? "private, no-store" : "public, max-age=60, s-maxage=600, stale-while-revalidate=86400";
  sendJson(res, 200, { ok: true, ...out }, { cache });
});
