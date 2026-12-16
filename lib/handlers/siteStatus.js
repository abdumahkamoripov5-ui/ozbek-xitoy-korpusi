"use strict";
/** GET /api/site-status — public. Returns the maintenance switch. If the
 *  site_settings migration has not run yet, the site is treated as open. */
const { handler, sendJson } = require("../http");
const { supaFetch, qs } = require("../supabase");

const DEFAULT_MESSAGE = "Hozircha texnik ishlar olib borilmoqda. Noqulayliklar uchun uzr so‘raymiz.";

module.exports = handler(["GET"], async (req, res) => {
  const r = await supaFetch(`/rest/v1/site_settings${qs([["select", "value"], ["key", "eq.maintenance"], ["limit", 1]])}`, { service: true });
  const value = r.ok && Array.isArray(r.data) && r.data[0] ? r.data[0].value || {} : {};
  sendJson(res, 200, {
    ok: true,
    maintenance: { enabled: value.enabled === true, message: String(value.message || DEFAULT_MESSAGE) },
  });
});
