"use strict";
/** GET /api/auth/me — current user + profile from the verified JWT. */
const { handler, sendJson } = require("../http");
const { requireUser, getProfile } = require("../supabase");

module.exports = handler(["GET"], async (req, res) => {
  const { user, token } = await requireUser(req);
  const profile = await getProfile(user.id, token);
  sendJson(res, 200, {
    ok: true,
    user: { id: user.id, email: user.email },
    profile,
  });
});
