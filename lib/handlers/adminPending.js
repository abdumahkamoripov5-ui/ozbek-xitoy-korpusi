"use strict";
/** GET /api/admin/pending?page=&limit= — moderation queue (oldest first). */
const { handler, sendJson } = require("../http");
const { requireAdmin } = require("../supabase");
const { queryPairs } = require("../search");

module.exports = handler(["GET"], async (req, res) => {
  const { token } = await requireAdmin(req);
  if (!req.query) req.query = {};
  if (!req.query.sort) req.query.sort = "created_at";
  const out = await queryPairs(req, { token, statuses: ["pending"] });
  sendJson(res, 200, { ok: true, pending: out.data, pagination: out.pagination });
});
