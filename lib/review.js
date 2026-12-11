"use strict";
/** Admin approve/reject shared logic.
 *  Authorization (admin role) is checked server-side via requireAdmin.
 *  The state change itself is applied with the service_role key through the
 *  same columns the DB trigger guards; audit_logs rows are written by the
 *  `log_pair_review` trigger (single source of truth, also covers direct
 *  Supabase updates). See supabase/schema.sql. */
const { sendJson, readJsonBody, ApiError } = require("./http");
const { supaFetch, qs, requireAdmin, mapPair } = require("./supabase");
const { SELECT } = require("./search");
const { parsePairId, validateRejectReason } = require("./validate");

async function reviewPair(req, res, decision) {
  const { user } = await requireAdmin(req);
  const id = parsePairId(req.query && req.query.id);
  const body = req.method === "POST" ? await readJsonBody(req).catch(() => ({})) : {};
  const now = new Date().toISOString();

  const cur = await supaFetch(
    `/rest/v1/pairs${qs([["select", "id,status"], ["id", `eq.${id}`], ["limit", 1]])}`,
    { service: true },
  );
  if (!cur.ok) throw new ApiError(502, "Yozuvni olib bo‘lmadi");
  if (!Array.isArray(cur.data) || !cur.data.length) {
    sendJson(res, 404, { ok: false, error: "Yozuv topilmadi" });
    return;
  }
  // Lifecycle: pending --approve--> approved --reject--> rejected --approve--> approved …
  // Re-approving a rejected row and retracting an approved row (korpusdan olish)
  // are both allowed; repeating the same decision is a 409.
  const allowedFrom = decision === "approve" ? ["pending", "rejected"] : ["pending", "approved"];
  if (!allowedFrom.includes(cur.data[0].status)) {
    sendJson(res, 409, { ok: false, error: `Yozuv allaqachon ko‘rib chiqilgan (holat: ${cur.data[0].status})` });
    return;
  }

  const patch = decision === "approve"
    ? { status: "approved", reviewed_by: user.id, reviewed_at: now, reject_reason: null }
    : {
        status: "rejected",
        reviewed_by: user.id,
        reviewed_at: now,
        reject_reason: validateRejectReason(body),
      };

  const upd = await supaFetch(`/rest/v1/pairs${qs([["select", SELECT], ["id", `eq.${id}`]])}`, {
    method: "PATCH", service: true, body: patch, prefer: "return=representation",
  });
  if (!upd.ok) throw new ApiError(502, "Holatni yangilab bo‘lmadi");
  const row = Array.isArray(upd.data) ? upd.data[0] : upd.data;
  sendJson(res, 200, { ok: true, status: patch.status, pair: row ? mapPair(row) : undefined });
}

module.exports = { reviewPair };
