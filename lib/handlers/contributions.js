"use strict";
/** GET /api/my/contributions?page=&limit=
 *  The caller's own submissions (all statuses). submitted_by always comes
 *  from the verified JWT — a user can never list someone else's rows here;
 *  RLS enforces the same rule if this endpoint is bypassed. */
const { handler, sendJson } = require("../http");
const { requireUser, qs, supaFetch, mapPair } = require("../supabase");
const { pagination } = require("../http");
const { SELECT } = require("../search");

module.exports = handler(["GET"], async (req, res) => {
  const { user, token } = await requireUser(req);
  const { page, limit, offset } = pagination(req);
  const r = await supaFetch(`/rest/v1/pairs${qs([
    ["select", SELECT],
    ["submitted_by", `eq.${user.id}`],
    ["order", "created_at.desc,id.desc"],
    ["limit", limit],
    ["offset", offset],
  ])}`, { token, prefer: "count=exact" });
  if (!r.ok) {
    sendJson(res, 502, { ok: false, error: "Hissalarni olib bo‘lmadi" });
    return;
  }
  const cr = r.headers && r.headers.get ? r.headers.get("content-range") : null;
  const m = cr && /\/(?:\*|(\d+))\s*$/.exec(cr);
  const total = m && m[1] !== undefined ? Number(m[1]) : (Array.isArray(r.data) ? r.data.length : 0);
  sendJson(res, 200, {
    ok: true,
    contributions: (Array.isArray(r.data) ? r.data : []).map(mapPair),
    pagination: { page, limit, total, total_pages: Math.max(1, Math.ceil(total / limit)) },
  });
});
