"use strict";
/** POST /api/auth/register {name, email, password, occupation?}
 *  Delegates to Supabase Auth signup. The SPA normally uses the Supabase JS
 *  SDK directly (docs/API.md); this endpoint exists so API clients and tests
 *  have one contract. Profile row is created by the handle_new_user trigger.
 *  Never returns the password; session tokens (when email confirmation is
 *  disabled in Supabase) belong to the account owner and are returned so the
 *  SPA can call supabase.auth.setSession(). */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { supaFetch } = require("../supabase");
const { cleanText } = require("../validate");

module.exports = handler(["POST"], async (req, res) => {
  const body = await readJsonBody(req);
  const name = cleanText(body && body.name, "Ism", { max: 120 });
  const email = cleanText(body && body.email, "Email", { max: 254 }).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, "To‘g‘ri email yozing");
  const password = String((body && body.password) || "");
  if (password.length < 8) throw new ApiError(400, "Parol kamida 8 belgi bo‘lsin");
  const occupation = body.occupation ? cleanText(body.occupation, "Kasb/tur", { max: 80 }) : null;
  const r = await supaFetch("/auth/v1/signup", {
    method: "POST",
    body: { email, password, data: { name, occupation } },
  });
  if (!r.ok) {
    const msg = (r.data && (r.data.msg || r.data.message || r.data.error_description)) || "";
    if (/already.*registered|already exists/i.test(msg)) {
      sendJson(res, 409, { ok: false, error: "Bu email allaqachon ro‘yxatdan o‘tgan" });
      return;
    }
    throw new ApiError(400, "Ro‘yxatdan o‘tib bo‘lmadi. Ma’lumotlarni tekshirib qayta urinib ko‘ring.");
  }
  const user = r.data && (r.data.user || r.data);
  sendJson(res, 201, {
    ok: true,
    needs_email_confirmation: !r.data.access_token,
    user: user && user.id ? { id: user.id, email: user.email } : null,
    session: r.data.access_token ? {
      access_token: r.data.access_token,
      refresh_token: r.data.refresh_token,
      expires_at: r.data.expires_at,
    } : null,
  });
}, { rateLimit: { bucket: "auth-sensitive", limit: 10 } });
