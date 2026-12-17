"use strict";
/** POST /api/messages {message} — a signed-in user writes to the admin.
 *  Stored in public.user_messages (see supabase/migrations/20261217_user_messages.sql). */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { requireUser, supaFetch } = require("../supabase");

module.exports = handler(["POST"], async (req, res) => {
  const { user } = await requireUser(req);
  const body = await readJsonBody(req);
  const text = String((body && body.message) || "").trim();
  if (text.length < 5) throw new ApiError(400, "Xabar kamida 5 belgidan iborat bo‘lsin");
  if (text.length > 1000) throw new ApiError(400, "Xabar 1000 belgidan oshmasin");
  const r = await supaFetch("/rest/v1/user_messages", {
    method: "POST", service: true, prefer: "return=minimal",
    body: { user_id: user.id, body: text },
  });
  if (!r.ok) throw new ApiError(502, "Xabarni yuborib bo‘lmadi (migratsiya ishga tushirilganmi?)");
  sendJson(res, 201, { ok: true });
}, { rateLimit: { bucket: "user-messages", limit: 10 } });
