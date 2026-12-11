"use strict";
/** POST /api/auth/reset-request {email}
 *  Sends a Supabase password-reset email. The redirect URL must be allow-
 *  listed in Supabase Dashboard -> Authentication -> URL Configuration.
 *  Response is generic either way (no account enumeration). */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { supaFetch } = require("../supabase");
const { cleanText } = require("../validate");

function resetRedirect(req) {
  const configured = process.env.PASSWORD_RESET_REDIRECT_URL;
  if (configured) return configured;
  const origin = req.headers && req.headers.origin;
  const allowed = new Set([
    "https://ozbek-xitoy-korpusi.vercel.app",
    "http://localhost:3000",
    "http://localhost:8000",
  ]);
  if (origin && allowed.has(origin)) return `${origin}/`;
  return undefined;
}

module.exports = handler(["POST"], async (req, res) => {
  const body = await readJsonBody(req);
  const email = cleanText(body && body.email, "Email", { max: 254 }).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, "To‘g‘ri email yozing");
  const redirectTo = resetRedirect(req);
  try {
    await supaFetch("/auth/v1/recover", {
      method: "POST",
      body: { email, ...(redirectTo ? { options: { redirectTo } } : {}) },
    });
  } catch { /* generic response below */ }
  sendJson(res, 200, { ok: true, message: "Agar bunday hisob mavjud bo‘lsa, tiklash havolasi emailingizga yuboriladi." });
}, { rateLimit: { bucket: "auth-sensitive", limit: 10 } });
