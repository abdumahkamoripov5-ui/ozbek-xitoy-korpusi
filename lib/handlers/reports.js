"use strict";
/** POST /api/reports {pair_id, reason} — a logged-in user reports a wrong
 *  pair (translation, pinyin, audio…) for admin review. Reports land in the
 *  existing public.reports table and are worked off in the admin panel
 *  (/api/admin/reports). */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { requireUser, supaFetch, qs } = require("../supabase");
const { cleanText, parsePairId, HAN_RE } = require("../validate");
const { SELECT } = require("../search");

module.exports = handler(["POST"], async (req, res) => {
  const { user, token } = await requireUser(req);
  const body = await readJsonBody(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Ma’lumot yuborilmadi");
  const pairId = parsePairId(body.pair_id);
  const reason = cleanText(body.reason, "Xabar sababi", { max: 500 });
  // Optional suggested correction — stored with the report, applied to the
  // corpus only if an admin approves it in the reports queue.
  let suggestedZh = null, suggestedUz = null;
  if (body.suggested_zh) {
    suggestedZh = cleanText(body.suggested_zh, "Tuzatilgan xitoycha", { max: 500 });
    if (!HAN_RE.test(suggestedZh)) throw new ApiError(400, "Tuzatilgan xitoycha variantda iyeroglif topilmadi");
  }
  if (body.suggested_uz) {
    suggestedUz = cleanText(body.suggested_uz, "Tuzatilgan tarjima", { max: 1000 });
  }

  const pairRes = await supaFetch(
    `/rest/v1/pairs${qs([["select", SELECT], ["id", `eq.${pairId}`], ["limit", 1]])}`, { token });
  if (!pairRes.ok) throw new ApiError(502, "Juftlikni tekshirib bo‘lmadi");
  if (!Array.isArray(pairRes.data) || !pairRes.data.length) throw new ApiError(404, "Juftlik topilmadi");
  if (pairRes.data[0].status !== "approved") {
    // Pending pairs are already in the moderation queue; reporting is for
    // live corpus rows.
    throw new ApiError(400, "Bu juftlik allaqachon tekshiruvda");
  }

  const fullBody = { pair_id: pairId, reporter_id: user.id, reason };
  if (suggestedZh) fullBody.suggested_zh = suggestedZh;
  if (suggestedUz) fullBody.suggested_uz = suggestedUz;
  let ins = await supaFetch("/rest/v1/reports", {
    method: "POST", service: true, body: fullBody, prefer: "return=representation",
  });
  let suggestionSaved = Boolean(suggestedZh || suggestedUz);
  if (!ins.ok && suggestionSaved && ins.status === 400) {
    // Suggested_* columns not migrated yet (20261212_report_suggestions.sql):
    // keep the report itself, drop the suggestion instead of failing it.
    ins = await supaFetch("/rest/v1/reports", {
      method: "POST", service: true,
      body: { pair_id: pairId, reporter_id: user.id, reason },
      prefer: "return=representation",
    });
    suggestionSaved = false;
  }
  if (!ins.ok) throw new ApiError(502, "Xabarni yuborib bo‘lmadi");
  const report = Array.isArray(ins.data) ? ins.data[0] : ins.data;
  try {
    await supaFetch("/rest/v1/audit_logs", {
      method: "POST", service: true,
      body: { actor_id: user.id, action: "report.created", pair_id: pairId, metadata: { report_id: report?.id ?? null, suggestion: suggestionSaved } },
    });
  } catch { /* audit is best-effort; the report itself is already stored */ }
  sendJson(res, 201, { ok: true, report, suggestion_saved: suggestionSaved });
}, { rateLimit: { bucket: "reports", limit: 30 } });
