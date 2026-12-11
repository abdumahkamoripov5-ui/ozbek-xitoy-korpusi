"use strict";
/** POST /api/auth/login {email, password}
 *  Delegates to Supabase Auth password grant. Errors are deliberately
 *  generic (no account enumeration). Session tokens are returned to the
 *  account owner so the SPA can supabase.auth.setSession(); the SPA may
 *  equally use signInWithPassword directly. */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { supaFetch, getProfile } = require("../supabase");
const { cleanText } = require("../validate");

module.exports = handler(["POST"], async (req, res) => {
  const body = await readJsonBody(req);
  const email = cleanText(body && body.email, "Email", { max: 254 }).toLowerCase();
  const password = String((body && body.password) || "");
  if (!password) throw new ApiError(400, "Parolni kiriting");
  const r = await supaFetch("/auth/v1/token?grant_type=password", {
    method: "POST", body: { email, password },
  });
  if (!r.ok || !r.data || !r.data.access_token) {
    sendJson(res, 401, { ok: false, error: "Email yoki parol noto‘g‘ri" });
    return;
  }
  const user = r.data.user || {};
  let profile = null;
  try { profile = await getProfile(user.id, r.data.access_token); } catch { /* profile may lag signup */ }
  sendJson(res, 200, {
    ok: true,
    user: { id: user.id, email: user.email },
    profile,
    session: {
      access_token: r.data.access_token,
      refresh_token: r.data.refresh_token,
      expires_at: r.data.expires_at,
    },
  });
}, { rateLimit: { bucket: "auth-sensitive", limit: 10 } });
