"use strict";
/** Shared pair-search query builder (public search + admin list).
 *  Filters are expressed as PostgREST params; RLS (with the caller's JWT or
 *  the anon key) remains the hard security boundary — this only narrows rows. */
const { ApiError } = require("./http");
const { pagination } = require("./http");
const { DOMAINS, normalizeUz, normalizePinyinQuery, HAN_RE } = require("./validate");
const { qs, supaFetch, mapPair } = require("./supabase");

const SORTS = {
  id: "id.asc", "-id": "id.desc",
  created_at: "created_at.asc", "-created_at": "created_at.desc",
};
const SELECT = "id,zh,zh_seg,pinyin,uz,hsk,domain,source,license,status,reject_reason,audio_url,target_word,submitted_by,reviewed_by,reviewed_at,created_at,updated_at";

function wholeWordOr(q) {
  // zh_seg is space-separated tokens: match token at start / middle / end / alone.
  const esc = q.replace(/,/g, ""); // PostgREST or() separator safety
  return [
    `zh_seg.eq.${esc}`,
    `zh_seg.ilike.${esc} *`,
    `zh_seg.ilike.* ${esc} *`,
    `zh_seg.ilike.* ${esc}`,
  ].join(",");
}

function searchOr(q, whole) {
  q = q.trim();
  if (whole && HAN_RE.test(q)) return wholeWordOr(q);
  const parts = [];
  parts.push(`zh.ilike.%${q}%`);
  parts.push(`zh_seg.ilike.%${q}%`);
  const uzQ = normalizeUz(q);
  if (uzQ) parts.push(`uz_norm.ilike.%${uzQ}%`);
  const pinQ = normalizePinyinQuery(q);
  if (pinQ) parts.push(`pinyin_norm.ilike.%${pinQ}%`);
  return parts.join(",");
}

/**
 * Run a paginated pairs query.
 * opts: { token, service, statuses: string[] (required, never empty),
 *         allowAllStatuses: bool }
 */
async function queryPairs(req, { token, service = false, statuses, searchStatuses = null }) {
  const q = req.query || {};
  const { page, limit, offset } = pagination(req);

  let statusFilter;
  if (searchStatuses) statusFilter = `in.(${searchStatuses.join(",")})`;
  else statusFilter = `eq.${statuses[0]}`;

  const pairs = [
    ["select", SELECT],
    ["status", statusFilter],
    ["limit", limit],
    ["offset", offset],
  ];

  const sort = SORTS[q.sort] || (searchStatuses ? "id.asc" : "id.asc");
  pairs.push(["order", `${sort},id.asc`]);

  if (q.hsk !== undefined && q.hsk !== "") {
    const hsk = Number(q.hsk);
    if (!Number.isInteger(hsk) || hsk < 1 || hsk > 3) throw new ApiError(400, "HSK qiymati 1–3 oraliqda bo‘lsin");
    pairs.push(["hsk", `eq.${hsk}`]);
  }
  if (q.domain) {
    if (!DOMAINS.has(q.domain)) throw new ApiError(400, "Noto‘g‘ri soha qiymati");
    pairs.push(["domain", `eq.${q.domain}`]);
  }
  if (q.checked === "1" || q.checked === "true") pairs.push(["reviewed_by", "not.is.null"]);
  if (q.submitted_by) pairs.push(["submitted_by", `eq.${q.submitted_by}`]);

  const text = (q.q || "").trim();
  if (text) pairs.push(["or", `(${searchOr(text, q.whole === "1" || q.whole === "true")})`]);

  const r = await supaFetch(`/rest/v1/pairs${qs(pairs)}`, {
    token, service, prefer: "count=exact",
  });
  if (!r.ok) throw new ApiError(502, "Qidiruvni bajarib bo‘lmadi");
  const cr = r.headers && r.headers.get ? r.headers.get("content-range") : null;
  const m = cr && /\/(?:\*|(\d+))\s*$/.exec(cr);
  const total = m && m[1] !== undefined ? Number(m[1]) : (Array.isArray(r.data) ? r.data.length : 0);
  const rows = (Array.isArray(r.data) ? r.data : []).map(mapPair);
  return {
    data: rows,
    pagination: { page, limit, total, total_pages: Math.max(1, Math.ceil(total / limit)) },
  };
}

module.exports = { queryPairs, SELECT, searchOr, wholeWordOr };
