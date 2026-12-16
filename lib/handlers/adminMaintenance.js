"use strict";
/** GET /api/admin/maintenance — current switch (admin only).
 *  PUT /api/admin/maintenance {enabled, message} — turn the site closed/open. */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { supaFetch, qs, requireAdmin } = require("../supabase");

const DEFAULT_MESSAGE = "Hozircha texnik ishlar olib borilmoqda. Noqulayliklar uchun uzr so‘raymiz.";

async function readSwitch() {
  const r = await supaFetch(`/rest/v1/site_settings${qs([["select", "value"], ["key", "eq.maintenance"], ["limit", 1]])}`, { service: true });
  if (!r.ok) throw new ApiError(502, "Sayt holatini olib bo‘lmadi (migratsiya ishga tushirilganmi?)");
  const value = Array.isArray(r.data) && r.data[0] ? r.data[0].value || {} : {};
  return { enabled: value.enabled === true, message: String(value.message || DEFAULT_MESSAGE) };
}

module.exports = handler(["GET", "PUT"], async (req, res) => {
  await requireAdmin(req);
  if (req.method === "GET") {
    sendJson(res, 200, { ok: true, maintenance: await readSwitch() });
    return;
  }
  const body = await readJsonBody(req);
  if (typeof body.enabled !== "boolean") throw new ApiError(400, "enabled rost yoki yolg‘on bo‘lishi kerak");
  const message = String(body.message || "").trim().slice(0, 300) || DEFAULT_MESSAGE;
  const value = { enabled: body.enabled, message };
  const r = await supaFetch("/rest/v1/site_settings?on_conflict=key", {
    method: "POST", service: true,
    prefer: "resolution=merge-duplicates,return=minimal",
    body: { key: "maintenance", value, updated_at: new Date().toISOString() },
  });
  if (!r.ok) throw new ApiError(502, "Sayt holatini saqlab bo‘lmadi (migratsiya ishga tushirilganmi?)");
  sendJson(res, 200, { ok: true, maintenance: value });
}, {
  rateLimit: { bucket: "admin-write", limit: 120 },
});
