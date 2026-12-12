"use strict";
/** GET /api/pairs/:id — one pair. Visibility is decided by RLS:
 *  anon/authenticated see approved rows, the submitter sees their own,
 *  admins see everything. Optional Bearer token is forwarded; if it is
 *  stale (PostgREST 401), the read is retried as anon, and non-approved
 *  rows are additionally gated handler-side (defense in depth — never
 *  leak pending/rejected rows, incl. reject_reason, on RLS drift). */
const { handler, sendJson, ApiError, rateLimit } = require("../http");
const { supaFetch, qs, bearerToken, mapPair, requireUser, getProfile } = require("../supabase");
const { parsePairId } = require("../validate");
const { SELECT } = require("../search");

module.exports = handler(["GET"], async (req, res) => {
  rateLimit(req, "pairs-read", 120);
  const id = parsePairId(req.query && req.query.id);
  const token = bearerToken(req) || undefined;
  const path = `/rest/v1/pairs${qs([["select", SELECT], ["id", `eq.${id}`], ["limit", 1]])}`;
  let r = await supaFetch(path, { token });
  if (!r.ok && r.status === 401 && token) r = await supaFetch(path, {});
  if (!r.ok) throw new ApiError(502, "Ma’lumotni olib bo‘lmadi");
  if (!Array.isArray(r.data) || !r.data.length) {
    sendJson(res, 404, { ok: false, error: "Yozuv topilmadi" });
    return;
  }
  const row = r.data[0];
  if (row.status !== "approved") {
    let allowed = false;
    if (token) {
      try {
        const { user } = await requireUser(req);
        if (row.submitted_by && String(row.submitted_by) === String(user.id)) allowed = true;
        else {
          const profile = await getProfile(user.id, token);
          allowed = Boolean(profile && profile.role === "admin");
        }
      } catch { allowed = false; }
    }
    if (!allowed) {
      sendJson(res, 404, { ok: false, error: "Yozuv topilmadi" });
      return;
    }
  }
  sendJson(res, 200, { ok: true, pair: mapPair(row) });
});
