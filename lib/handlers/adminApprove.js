"use strict";
/** POST /api/admin/pairs/:id/approve — admin only.
 *  Sets status=approved, reviewed_by=<admin>, reviewed_at=now. Audit log is
 *  written by the DB trigger (log_pair_review). */
const { handler } = require("../http");
const { reviewPair } = require("../review");

module.exports = handler(["POST"], (req, res) => reviewPair(req, res, "approve"), {
  rateLimit: { bucket: "admin-write", limit: 120 },
});
