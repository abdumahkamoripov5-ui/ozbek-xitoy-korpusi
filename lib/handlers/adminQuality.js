"use strict";
/** GET /api/admin/quality — corpus health counters for the admin overview:
 *  approved rows missing target_word / audio, unchecked rows, open reports.
 *  All counts are exact PostgREST head counts via the service role. */
const { handler, sendJson } = require("../http");
const { requireAdmin, countRows } = require("../supabase");

module.exports = handler(["GET"], async (req, res) => {
  await requireAdmin(req);
  const approved = [["status", "eq.approved"]];
  const [totalApproved, pending, nullTarget, nullAudio, unchecked, openReports] = await Promise.all([
    countRows("pairs", approved, { service: true }),
    countRows("pairs", [["status", "eq.pending"]], { service: true }),
    countRows("pairs", [...approved, ["target_word", "is.null"]], { service: true }),
    countRows("pairs", [...approved, ["audio_url", "is.null"]], { service: true }),
    countRows("pairs", [...approved, ["reviewed_by", "is.null"]], { service: true }),
    countRows("reports", [["status", "eq.open"]], { service: true }),
  ]);
  sendJson(res, 200, {
    ok: true,
    quality: { total_approved: totalApproved, pending, null_target: nullTarget, null_audio: nullAudio, unchecked, open_reports: openReports },
  });
}, { rateLimit: { bucket: "admin-read", limit: 60 } });
