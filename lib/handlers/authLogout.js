"use strict";
/** POST /api/auth/logout — invalidate the caller's Supabase session (scope=local). */
const { handler, sendJson } = require("../http");
const { bearerToken, supaFetch } = require("../supabase");

module.exports = handler(["POST"], async (req, res) => {
  const token = bearerToken(req);
  if (token) {
    try { await supaFetch("/auth/v1/logout?scope=local", { method: "POST", token }); } catch { /* idempotent */ }
  }
  sendJson(res, 200, { ok: true });
});
