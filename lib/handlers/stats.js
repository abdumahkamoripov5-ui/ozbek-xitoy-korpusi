"use strict";
/** Public corpus statistics — single source of truth: the stats_overview()
 *  SQL function (supabase/schema.sql). Falls back to per-group counts via
 *  PostgREST count queries when the RPC is not deployed yet.
 *  Counts approved pairs only for by_hsk/by_domain; statuses are global. */
const { handler, sendJson, ApiError, firstParam } = require("../http");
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

/* Filtered stats (?hsk=1..3&domain=...): headline counts respect BOTH filters;
 * by_hsk respects the domain filter only and by_domain the hsk filter only
 * (cross-filtered breakdowns, like faceted search). Top-words/month/contributor
 * blocks are omitted in filtered mode (the frontend hides them). */
async function viaCountsFiltered(hsk, domain) {
  const f = [];
  if (hsk) f.push(["hsk", `eq.${hsk}`]);
  if (domain) f.push(["domain", `eq.${domain}`]);
  const approved = [["status", "eq.approved"], ...f];
  const byHsk = {};
  for (const h of [1, 2, 3]) {
    const filters = [["status", "eq.approved"], ["hsk", `eq.${h}`]];
    if (domain) filters.push(["domain", `eq.${domain}`]);
    byHsk[`HSK ${h}`] = await countRows("pairs", filters, { service: false });
  }
  const byDomain = {};
  for (const d of DOMAINS) {
    const filters = [["status", "eq.approved"], ["domain", `eq.${d}`]];
    if (hsk) filters.push(["hsk", `eq.${hsk}`]);
    byDomain[d] = await countRows("pairs", filters, { service: false });
  }
  return {
    total_approved: await countRows("pairs", approved, { service: false }),
    total_pending: await countRows("pairs", [["status", "eq.pending"]], { service: true }),
    total_rejected: await countRows("pairs", [["status", "eq.rejected"]], { service: true }),
    checked: await countRows("pairs", [...approved, ["reviewed_by", "not.is.null"]], { service: false }),
    with_audio: await countRows("pairs", [...approved, ["audio_url", "not.is.null"]], { service: false }),
    users: await countRows("profiles", [], { service: true }),
    by_hsk: byHsk,
    by_domain: byDomain,
    note: "Filtrlangan statistika: ko'rsatkichlar hsk/domain kesimida hisoblandi",
  };
}

module.exports = handler(["GET"], async (req, res) => {
  const q = req.query || {};
  let filterHsk = null, filterDomain = null;
  const hskRaw = firstParam(q.hsk);
  if (hskRaw !== undefined && hskRaw !== "") {
    filterHsk = Number(hskRaw);
    if (!Number.isInteger(filterHsk) || filterHsk < 1 || filterHsk > 3) throw new ApiError(400, "HSK qiymati 1–3 oraliqda bo‘lsin");
  }
  const domainRaw = firstParam(q.domain);
  if (domainRaw) {
    if (!DOMAINS.has(domainRaw)) throw new ApiError(400, "Noto‘g‘ri soha qiymati");
    filterDomain = domainRaw;
  }
  let stats = null;
  if (filterHsk || filterDomain) {
    stats = await viaCountsFiltered(filterHsk, filterDomain);
  } else {
    try { stats = await viaRpc(); } catch (e) { if (e instanceof ApiError && e.status === 503) throw e; }
    if (!stats || stats.total_approved === undefined) stats = await viaCounts();
  }
  // "with_audio" from the DB counts audio_url only; imported corpus rows are
  // playable via synthesized audio/uzhz-######.mp3 paths (see mapPair), so add
  // those to keep the public statistic truthful. Best-effort: keep the DB
  // number if the extra count fails. reviewed_by is not filtered out: an
  // imported row an admin retracts and re-approves stays playable.
  try {
    const playableFilters = [
      ["status", "eq.approved"], ["submitted_by", "is.null"],
      ["audio_url", "is.null"], ["id", "lte.10000"],
    ];
    if (filterHsk) playableFilters.push(["hsk", `eq.${filterHsk}`]);
    if (filterDomain) playableFilters.push(["domain", `eq.${filterDomain}`]);
    const importedPlayable = await countRows("pairs", playableFilters, { service: false });
    if (Number.isFinite(importedPlayable)) {
      stats = { ...stats, with_audio: (Number(stats.with_audio) || 0) + importedPlayable };
    }
  } catch { /* keep DB count */ }
  // Defense in depth: never expose contributor email addresses publicly, even
  // if an older stats_overview() RPC (name fallback = email) is still deployed.
  if (Array.isArray(stats.top_contributors)) {
    stats = {
      ...stats,
      top_contributors: stats.top_contributors.map(c => ({
        name: /^\S+@\S+\.\S+$/.test(String(c.name || "")) ? "Foydalanuvchi" : c.name,
        count: c.count,
      })),
    };
  }
  // Public, shared by every visitor: let the CDN keep it for 5 minutes so
  // cache misses (which recount the corpus, ~4 s cold) stay rare.
  sendJson(res, 200, { ok: true, stats }, { cache: "public, max-age=60, s-maxage=300, stale-while-revalidate=3600" });
}, { rateLimit: { bucket: "stats-read", limit: 60 } });
