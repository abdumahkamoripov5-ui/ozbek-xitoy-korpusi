"use strict";
/** POST /api/auth/password {password} — change password for the logged-in user.
 *  Delegated to Supabase Auth (PUT /auth/v1/user with the caller's JWT);
 *  passwords are never stored or logged by this codebase. Minimum length is
 *  enforced here and by the Supabase Auth policy. */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { requireUser, supaFetch } = require("../supabase");

module.exports = handler(["POST"], async (req, res) => {
  const { token } = await requireUser(req);
  const body = await readJsonBody(req);
  const password = String((body && body.password) || "");
  if (password.length < 8) throw new ApiError(400, "Parol kamida 8 belgi bo‘lsin");
  if (password.length > 128) throw new ApiError(400, "Parol juda uzun");
  const r = await supaFetch("/auth/v1/user", { method: "PUT", token, body: { password } });
  if (!r.ok) throw new ApiError(400, "Parolni o‘zgartirib bo‘lmadi");
  sendJson(res, 200, { ok: true });
}, { rateLimit: { bucket: "auth-sensitive", limit: 10 } });
