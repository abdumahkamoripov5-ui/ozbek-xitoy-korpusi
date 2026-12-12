"use strict";
/** PATCH /api/auth/profile {name?, occupation?}
 *  Allow-listed fields only: role/email/id in the body are rejected, and the
 *  DB trigger additionally forbids self-promotion to admin. Applied with the
 *  caller's own JWT so RLS restricts the update to their own row. */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { requireUser, supaFetch, qs, getProfile } = require("../supabase");
const { cleanText } = require("../validate");

module.exports = handler(["PATCH", "POST"], async (req, res) => {
  const { user, token } = await requireUser(req);
  const body = await readJsonBody(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "Ma’lumot yuborilmadi");
  }
  for (const forbidden of ["role", "email", "id"]) {
    if (body && forbidden in body) throw new ApiError(400, `${forbidden} maydonini o‘zgartirib bo‘lmaydi`);
  }
  const patch = {};
  if (body.name !== undefined) patch.name = cleanText(body.name, "Ism", { max: 120 });
  if (body.occupation !== undefined) {
    patch.occupation = body.occupation ? cleanText(body.occupation, "Kasb/tur", { max: 80 }) : null;
  }
  if (!Object.keys(patch).length) throw new ApiError(400, "Yangilanadigan maydon yuborilmadi (name, occupation)");
  const r = await supaFetch(`/rest/v1/profiles${qs([["id", `eq.${user.id}`]])}`, {
    method: "PATCH", token, body: patch, prefer: "return=representation",
  });
  if (!r.ok) throw new ApiError(502, "Profilni yangilab bo‘lmadi");
  const profile = Array.isArray(r.data) && r.data.length ? r.data[0] : await getProfile(user.id, token);
  sendJson(res, 200, { ok: true, profile });
}, { rateLimit: { bucket: "auth-write", limit: 30 } });
