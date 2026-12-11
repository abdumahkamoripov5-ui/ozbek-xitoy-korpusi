"use strict";
const { handler, sendJson } = require("../http");
const { env } = require("../supabase");

module.exports = handler(["GET"], async (req, res) => {
  const e = env();
  sendJson(res, 200, {
    ok: true,
    mode: "production",
    supabase_configured: Boolean(e.url && e.anonKey),
    service_role_configured: Boolean(e.serviceKey),
    time: new Date().toISOString(),
  });
});
