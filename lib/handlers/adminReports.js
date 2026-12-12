"use strict";
/** Admin moderation of user reports.
 *  GET   /api/admin/reports?status=open|resolved|dismissed|all
 *        -> reports (newest first) joined with the reported pair + reporter name
 *  PATCH /api/admin/reports/:id {status:"resolved"|"dismissed"}
 *        -> updates status; resolving writes a report.resolved audit row. */
const { handler, sendJson, readJsonBody, ApiError, firstParam } = require("../http");
const { requireAdmin, supaFetch, qs } = require("../supabase");
const { parsePairId } = require("../validate");
const { SELECT } = require("../search");

const STATUSES = new Set(["open", "resolved", "dismissed"]);

async function listReports(req, res) {
  await requireAdmin(req);
  const status = firstParam(req.query && req.query.status) || "open";
  if (status !== "all" && !STATUSES.has(status)) throw new ApiError(400, "Noto‘g‘ri holat qiymati");
  const filters = [["select", "*"], ["order", "created_at.desc"], ["limit", "200"]];
  if (status !== "all") filters.push(["status", `eq.${status}`]);
  const r = await supaFetch(`/rest/v1/reports${qs(filters)}`, { service: true });
  if (!r.ok) throw new ApiError(502, "Xabarlarni olib bo‘lmadi");
  const rows = Array.isArray(r.data) ? r.data : [];
  const pairIds = [...new Set(rows.map(x => x.pair_id))];
  const reporterIds = [...new Set(rows.map(x => x.reporter_id).filter(Boolean))];
  let pairById = new Map(), nameById = new Map();
  if (pairIds.length) {
    const pr = await supaFetch(
      `/rest/v1/pairs${qs([["select", SELECT], ["id", `in.(${pairIds.join(",")})`], ["limit", String(pairIds.length)]])}`,
      { service: true });
    if (pr.ok && Array.isArray(pr.data)) pairById = new Map(pr.data.map(p => [p.id, p]));
  }
  if (reporterIds.length) {
    const pf = await supaFetch(
      `/rest/v1/profiles${qs([["select", "id,name"], ["id", `in.(${reporterIds.join(",")})`], ["limit", String(reporterIds.length)]])}`,
      { service: true });
    if (pf.ok && Array.isArray(pf.data)) nameById = new Map(pf.data.map(p => [p.id, p.name]));
  }
  sendJson(res, 200, {
    ok: true,
    reports: rows.map(x => ({
      ...x,
      reporter_name: x.reporter_id ? (nameById.get(x.reporter_id) || "Foydalanuvchi") : "Mehmon",
      pair: pairById.get(x.pair_id) || null,
    })),
  });
}

async function updateReport(req, res) {
  const { user } = await requireAdmin(req);
  const id = parsePairId(req.query && req.query.id);
  const body = await readJsonBody(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Ma’lumot yuborilmadi");
  const status = body.status;
  if (!STATUSES.has(status) || status === "open") throw new ApiError(400, "Holat resolved/dismissed bo‘lishi kerak");
  const upd = await supaFetch(`/rest/v1/reports${qs([["id", `eq.${id}`]])}`, {
    method: "PATCH", service: true, body: { status }, prefer: "return=representation",
  });
  if (!upd.ok) throw new ApiError(502, "Xabar holatini yangilab bo‘lmadi");
  const row = Array.isArray(upd.data) ? upd.data[0] : upd.data;
  if (status === "resolved" && row) {
    try {
      await supaFetch("/rest/v1/audit_logs", {
        method: "POST", service: true,
        body: { actor_id: user.id, action: "report.resolved", pair_id: row.pair_id, metadata: { report_id: row.id } },
      });
    } catch { /* audit is best-effort */ }
  }
  sendJson(res, 200, { ok: true, report: row || null });
}

module.exports = handler(["GET", "PATCH"], async (req, res) => {
  if (req.method === "PATCH") return updateReport(req, res);
  return listReports(req, res);
}, { rateLimit: { bucket: "admin-write", limit: 120 } });
