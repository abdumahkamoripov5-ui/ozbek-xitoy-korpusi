"use strict";
/** POST /api/auth/heartbeat — a signed-in user reports they are active.
 *  Sets profiles.last_seen_at; the admin panel shows Online when it is recent. */
const { handler, sendJson } = require("../http");
const { requireUser, supaFetch, qs } = require("../supabase");

module.exports = handler(["POST"], async (req, res) => {
  const { user } = await requireUser(req);
  const r = await supaFetch(`/rest/v1/profiles${qs([["id", `eq.${user.id}`]])}`, {
    method: "PATCH", service: true, prefer: "return=minimal",
    body: { last_seen_at: new Date().toISOString() },
  });
  sendJson(res, 200, { ok: r.ok === true });
});
