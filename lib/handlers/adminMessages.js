"use strict";
/** GET   /api/admin/messages?status=open|read|closed|all — messages from users (admin only),
 *        newest first, with the sender's name and email.
 *  PATCH /api/admin/messages {id, status: "read"|"closed"|"open"} — update a message's status. */
const { handler, sendJson, readJsonBody, ApiError, firstParam } = require("../http");
const { requireAdmin, supaFetch, qs } = require("../supabase");

const STATUSES = new Set(["open", "read", "closed"]);

module.exports = handler(["GET", "PATCH"], async (req, res) => {
  await requireAdmin(req);
  if (req.method === "PATCH") {
    const body = await readJsonBody(req);
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, "Xabar raqami noto‘g‘ri");
    if (!STATUSES.has(body.status)) throw new ApiError(400, "Noto‘g‘ri holat");
    const r = await supaFetch(`/rest/v1/user_messages${qs([["id", `eq.${id}`]])}`, {
      method: "PATCH", service: true, prefer: "return=minimal", body: { status: body.status },
    });
    if (!r.ok) throw new ApiError(502, "Holatni saqlab bo‘lmadi");
    sendJson(res, 200, { ok: true });
    return;
  }
  const status = firstParam(req.query && req.query.status) || "open";
  if (status !== "all" && !STATUSES.has(status)) throw new ApiError(400, "Noto‘g‘ri holat");
  const filters = [["select", "*"], ["order", "created_at.desc"], ["limit", "200"]];
  if (status !== "all") filters.push(["status", `eq.${status}`]);
  const r = await supaFetch(`/rest/v1/user_messages${qs(filters)}`, { service: true });
  if (!r.ok) throw new ApiError(502, "Xabarlarni olib bo‘lmadi (migratsiya ishga tushirilganmi?)");
  const rows = Array.isArray(r.data) ? r.data : [];
  const ids = [...new Set(rows.map(x => x.user_id))];
  const byId = new Map();
  if (ids.length) {
    const pf = await supaFetch(`/rest/v1/profiles${qs([["select", "id,name,email"], ["id", `in.(${ids.join(",")})`], ["limit", String(ids.length)]])}`, { service: true });
    if (pf.ok && Array.isArray(pf.data)) pf.data.forEach(p => byId.set(p.id, p));
  }
  sendJson(res, 200, {
    ok: true,
    messages: rows.map(x => ({ ...x, sender: byId.get(x.user_id) || null })),
  });
}, { rateLimit: { bucket: "admin-messages", limit: 120 } });
