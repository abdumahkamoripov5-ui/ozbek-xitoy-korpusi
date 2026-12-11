"use strict";
/** GET /api/admin/stats — admin counts incl. statuses and users. */
const { handler, sendJson } = require("../http");
const { requireAdmin, countRows } = require("../supabase");

module.exports = handler(["GET"], async (req, res) => {
  await requireAdmin(req);
  const [pending, approved, rejected, checked, users, admins] = await Promise.all([
    countRows("pairs", [["status", "eq.pending"]]),
    countRows("pairs", [["status", "eq.approved"]]),
    countRows("pairs", [["status", "eq.rejected"]]),
    countRows("pairs", [["status", "eq.approved"], ["reviewed_by", "not.is.null"]]),
    countRows("profiles", []),
    countRows("profiles", [["role", "eq.admin"]]),
  ]);
  sendJson(res, 200, {
    ok: true,
    stats: { pending, approved, rejected, checked, users, admins, total: pending + approved + rejected },
  });
});
