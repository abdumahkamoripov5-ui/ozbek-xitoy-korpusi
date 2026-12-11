"use strict";
/** GET /api/admin/pairs?status=&q=&hsk=&domain=&page=&limit=&sort=
 *  Admin-only pair listing across statuses (default: all statuses). */
const { handler, sendJson, ApiError } = require("../http");
const { requireAdmin } = require("../supabase");
const { queryPairs } = require("../search");

const STATUSES = ["pending", "approved", "rejected"];

module.exports = handler(["GET"], async (req, res) => {
  const { token } = await requireAdmin(req);
  const status = (req.query && req.query.status) || "";
  if (status && !STATUSES.includes(status)) throw new ApiError(400, "Noto‘g‘ri status qiymati");
  const out = await queryPairs(req, {
    token,
    statuses: status ? [status] : STATUSES,
    searchStatuses: status ? null : STATUSES,
  });
  sendJson(res, 200, { ok: true, pairs: out.data, pagination: out.pagination });
});
