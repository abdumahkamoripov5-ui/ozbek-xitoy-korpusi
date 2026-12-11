"use strict";
/** GET /api/admin/users?page=&limit= — admin-only profile list.
 *  Emails are exposed only after the server-side admin check. */
const { handler, sendJson, pagination, ApiError } = require("../http");
const { requireAdmin, supaFetch, qs } = require("../supabase");

module.exports = handler(["GET"], async (req, res) => {
  await requireAdmin(req);
  const { page, limit, offset } = pagination(req);
  const r = await supaFetch(`/rest/v1/profiles${qs([
    ["select", "id,name,email,occupation,role,created_at,updated_at"],
    ["order", "created_at.asc"],
    ["limit", limit],
    ["offset", offset],
  ])}`, { service: true, prefer: "count=exact" });
  if (!r.ok) throw new ApiError(502, "Foydalanuvchilarni olib bo‘lmadi");
  const cr = r.headers && r.headers.get ? r.headers.get("content-range") : null;
  const m = cr && /\/(?:\*|(\d+))\s*$/.exec(cr);
  const total = m && m[1] !== undefined ? Number(m[1]) : (Array.isArray(r.data) ? r.data.length : 0);
  sendJson(res, 200, {
    ok: true,
    users: Array.isArray(r.data) ? r.data : [],
    pagination: { page, limit, total, total_pages: Math.max(1, Math.ceil(total / limit)) },
  });
});
