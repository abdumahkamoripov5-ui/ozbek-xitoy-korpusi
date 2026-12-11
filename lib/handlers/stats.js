"use strict";
/** Public corpus statistics — single source of truth: the stats_overview()
 *  SQL function (supabase/schema.sql). Falls back to per-group counts via
 *  PostgREST count queries when the RPC is not deployed yet.
 *  Counts approved pairs only for by_hsk/by_domain; statuses are global. */
const { handler, sendJson, ApiError } = require("../http");
const { supaFetch, countRows } = require("../supabase");
const { DOMAINS } = require("../validate");

async function viaRpc() {
  const r = await supaFetch("/rest/v1/rpc/stats_overview", {
    method: "POST", body: {}, service: false,
  });
  if (!r.ok) return null;
  const row = Array.isArray(r.data) ? r.data[0] : r.data;
  return row && typeof row === "object" ? row : null;
}

async function viaCounts() {
  const byHsk = {};
  for (const h of [1, 2, 3]) {
    byHsk[`HSK ${h}`] = await countRows("pairs", [["status", "eq.approved"], ["hsk", `eq.${h}`]], { service: false });
  }
  const byDomain = {};
  for (const d of DOMAINS) {
    byDomain[d] = await countRows("pairs", [["status", "eq.approved"], ["domain", `eq.${d}`]], { service: false });
  }
  return {
    total_approved: await countRows("pairs", [["status", "eq.approved"]], { service: false }),
    total_pending: await countRows("pairs", [["status", "eq.pending"]], { service: true }),
    total_rejected: await countRows("pairs", [["status", "eq.rejected"]], { service: true }),
    checked: await countRows("pairs", [["status", "eq.approved"], ["reviewed_by", "not.is.null"]], { service: false }),
    with_audio: await countRows("pairs", [["status", "eq.approved"], ["audio_url", "not.is.null"]], { service: false }),
    users: await countRows("profiles", [], { service: true }),
    by_hsk: byHsk,
    by_domain: byDomain,
    note: "RPC stats_overview topilmadi — count fallback ishlatildi",
  };
}

module.exports = handler(["GET"], async (req, res) => {
  let stats = null;
  try { stats = await viaRpc(); } catch (e) { if (e instanceof ApiError && e.status === 503) throw e; }
  if (!stats || stats.total_approved === undefined) stats = await viaCounts();
  sendJson(res, 200, { ok: true, stats });
});
