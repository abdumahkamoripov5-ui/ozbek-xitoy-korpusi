"use strict";
/** POST /api/admin/pairs/:id/reject {reject_reason} — admin only.
 *  reject_reason is mandatory. Sets status=rejected + reviewer + reason;
 *  audit log via DB trigger. */
const { handler } = require("../http");
const { reviewPair } = require("../review");

module.exports = handler(["POST"], (req, res) => reviewPair(req, res, "reject"), {
  rateLimit: { bucket: "admin-write", limit: 120 },
});
