"use strict";
const { handler, sendJson } = require("../http");
const { env } = require("../supabase");

module.exports = handler(["GET"], async (req, res) => {
  const e = env();
  // Startup probe: the answer changes only on redeploy, so let the CDN cache it.
  // (`time` is omitted so responses can actually be shared.)
  sendJson(res, 200, {
    ok: true,
    mode: "production",
    supabase_configured: Boolean(e.url && e.anonKey),
    service_role_configured: Boolean(e.serviceKey),
  }, { cache: "public, max-age=60, s-maxage=300" });
});
