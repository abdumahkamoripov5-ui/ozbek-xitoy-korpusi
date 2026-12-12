"use strict";
/** PATCH /api/admin/users/:id {role: "user"|"admin"} — admin changes a role.
 *  Guards: an admin cannot demote themselves, and the last remaining admin
 *  cannot be demoted (the panel must always have an operator). The profiles
 *  guard trigger (guard_profile_change) also allows this only for admins /
 *  service_role; this handler runs with the service key AFTER requireAdmin. */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { supaFetch, qs, requireAdmin, countRows } = require("../supabase");

const ROLES = ["user", "admin"];

module.exports = handler(["PATCH"], async (req, res) => {
  const { user } = await requireAdmin(req);
  const id = String((req.query && req.query.id) || "").trim();
  if (!id) throw new ApiError(400, "Foydalanuvchi identifikatori kerak");
  const body = await readJsonBody(req);
  const role = String((body && body.role) || "").trim();
  if (!ROLES.includes(role)) throw new ApiError(400, "Noto‘g‘ri rol qiymati");

  const cur = await supaFetch(
    `/rest/v1/profiles${qs([["select", "id,role"], ["id", `eq.${id}`], ["limit", 1]])}`,
    { service: true },
  );
  if (!cur.ok) throw new ApiError(502, "Foydalanuvchini olib bo‘lmadi");
  if (!Array.isArray(cur.data) || !cur.data.length) {
    sendJson(res, 404, { ok: false, error: "Foydalanuvchi topilmadi" });
    return;
  }
  const target = cur.data[0];
  if (role === target.role) {
    sendJson(res, 200, { ok: true, id: target.id, role: target.role });
    return;
  }
  if (role === "user") {
    if (String(target.id) === String(user.id)) {
      throw new ApiError(400, "O‘zingizni administratordan tushirib bo‘lmaydi");
    }
    const admins = await countRows("profiles", [["role", "eq.admin"]]);
    if (target.role === "admin" && admins <= 1) {
      throw new ApiError(400, "Oxirgi administratorni tushirib bo‘lmaydi");
    }
  }

  const upd = await supaFetch(`/rest/v1/profiles${qs([["select", "id,role"], ["id", `eq.${id}`]])}`, {
    method: "PATCH", service: true, body: { role }, prefer: "return=representation",
  });
  if (!upd.ok) throw new ApiError(502, "Rolni o‘zgartirib bo‘lmadi");
  try {
    await supaFetch("/rest/v1/audit_logs", {
      method: "POST", service: true,
      body: { actor_id: user.id, action: "role.changed", target_user_id: target.id, metadata: { role } },
    });
  } catch { /* audit enum may predate the audit-actions migration; update itself succeeded */ }
  const row = Array.isArray(upd.data) ? upd.data[0] : upd.data;
  sendJson(res, 200, { ok: true, id: target.id, role: row ? row.role : role });
}, {
  rateLimit: { bucket: "admin-write", limit: 120 },
});
