"use strict";
/** Shared pair-search query builder (public search + admin list).
 *  Filters are expressed as PostgREST params; RLS (with the caller's JWT or
 *  the anon key) remains the hard security boundary — this only narrows rows. */
const { ApiError } = require("./http");
const { pagination, firstParam } = require("./http");
const { DOMAINS, normalizeUz, normalizePinyinQuery, HAN_RE } = require("./validate");
const PINYIN_SYLLABLES = require("./pinyinSyllables");
/* Textbook lesson -> words map (scripts/build_hsk_lessons.py). Empty when the
 * generated file is absent (e.g. partial deploy): ?lesson= then always 400s. */
let LESSONS = [];
try { LESSONS = require("./hsk_lessons.json"); } catch { LESSONS = []; }

const MAX_QUERY_LENGTH = 200;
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

/* Characters that would break PostgREST or()/ilike parsing if the raw user
 * query were interpolated: , ( ) * % _ and backslash. Spaces are kept (they
 * separate keywords; each keyword gets its own AND-ed or() group). */
function sanitizeTerm(s) {
  return String(s || "").replace(/[,()%_*\\]/g, " ").replace(/\s+/g, " ").trim();
}

/* Segment a compact toneless pinyin token ("xuexi") into syllables from the
 * corpus-derived inventory, producing the spaced form stored in pinyin_norm
 * ("xue xi"). Production rows store pinyin syllable-by-syllable, so without
 * this a query for xuéxí / xuexi finds nothing. Returns spaced variants
 * (longer syllables preferred, capped). Unknown tokens yield []. */
function segmentations(token, limit = 6) {
  if (!/^[a-z]{4,}$/.test(token)) return [];
  const results = [];
  const walk = (pos, parts) => {
    if (results.length >= limit || parts.length >= 6) return;
    if (pos === token.length) {
      if (parts.length > 1) results.push(parts.join(" "));
      return;
    }
    for (let ln = Math.min(6, token.length - pos); ln >= 2; ln--) {
      const piece = token.slice(pos, pos + ln);
      if (PINYIN_SYLLABLES.has(piece)) walk(pos + ln, [...parts, piece]);
    }
    if (token[pos] === "a") walk(pos + 1, [...parts, "a"]); // only 1-letter syllable
  };
  walk(0, []);
  return results;
}

function tokenOr(token, whole) {
  if (whole && HAN_RE.test(token)) return wholeWordOr(token);
  const parts = [];
  if (whole) {
    // Whole-word for non-Han tokens: space-bounded patterns on the normalized
    // columns (previously whole was silently ignored for uz/pinyin server-side).
    if (!HAN_RE.test(token)) {
      const uzQ = normalizeUz(token);
      if (uzQ) {
        parts.push(
          `uz_norm.eq.${uzQ}`,
          `uz_norm.ilike.${uzQ} *`,
          `uz_norm.ilike.* ${uzQ} *`,
          `uz_norm.ilike.* ${uzQ}`,
          `uz_norm.ilike.* ${uzQ}.`,
        );
      }
      const pinQ = normalizePinyinQuery(token);
      if (pinQ) {
        for (const v of new Set([pinQ, ...segmentations(pinQ)])) {
          parts.push(
            `pinyin_norm.eq.${v}`,
            `pinyin_norm.ilike.${v} *`,
            `pinyin_norm.ilike.* ${v} *`,
            `pinyin_norm.ilike.* ${v}`,
          );
        }
      }
    } else {
      parts.push(`zh.ilike.%${token}%`);
    }
    return parts.join(",");
  }
  parts.push(`zh.ilike.%${token}%`);
  parts.push(`zh_seg.ilike.%${token}%`);
  const uzQ = normalizeUz(token);
  if (uzQ) parts.push(`uz_norm.ilike.%${uzQ}%`);
  const pinQ = normalizePinyinQuery(token);
  if (pinQ) {
    parts.push(`pinyin_norm.ilike.%${pinQ}%`);
    for (const v of segmentations(pinQ)) parts.push(`pinyin_norm.ilike.%${v}%`);
  }
  return parts.join(",");
}

/* Backwards-compatible helper: or-string for the whole sanitized query.
 * queryPairs() now builds one AND-ed or() group PER KEYWORD via tokenOr(). */
function searchOr(q, whole) {
  const tokens = sanitizeTerm(q).split(" ").filter(Boolean);
  if (tokens.length === 1) return tokenOr(tokens[0], whole);
  return tokens.map(t => tokenOr(t, whole)).join(",");
}

/**
 * Run a paginated pairs query.
 * opts: { token, service, statuses: string[] (required, never empty),
 *         allowAllStatuses: bool }
 */
async function queryPairs(req, { token, service = false, statuses, searchStatuses = null }) {
  const rawQ = req.query || {};
  const q = {
    q: firstParam(rawQ.q), whole: firstParam(rawQ.whole), hsk: firstParam(rawQ.hsk),
    domain: firstParam(rawQ.domain), lesson: firstParam(rawQ.lesson),
    checked: firstParam(rawQ.checked), submitted_by: firstParam(rawQ.submitted_by),
    sort: firstParam(rawQ.sort),
  };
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
  if (q.lesson) {
    const les = LESSONS.find(l => l.id === q.lesson);
    if (!les) throw new ApiError(400, "Noto‘g‘ri dars qiymati");
    // Words are textbook dictionary entries; strip PostgREST-special chars anyway.
    const words = (les.words || []).map(w => String(w).replace(/[,()%_*\\]/g, "")).filter(Boolean);
    pairs.push(["target_word", words.length ? `in.(${words.join(",")})` : "eq.__no_match__"]);
  }
  if (q.checked === "1" || q.checked === "true") pairs.push(["reviewed_by", "not.is.null"]);
  if (q.submitted_by) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q.submitted_by)) {
      throw new ApiError(400, "Noto‘g‘ri foydalanuvchi identifikatori");
    }
    pairs.push(["submitted_by", `eq.${q.submitted_by}`]);
  }

  if ((q.q || "").trim().length > MAX_QUERY_LENGTH) {
    throw new ApiError(400, `Qidiruv juda uzun (maks ${MAX_QUERY_LENGTH} belgi)`);
  }
  const text = sanitizeTerm(q.q || "");
  if (text) {
    const whole = q.whole === "1" || q.whole === "true";
    // One or() group per keyword: repeated or= params are AND-ed by PostgREST,
    // so "学生 老师" requires BOTH keywords (each in any field).
    for (const token of text.split(" ")) pairs.push(["or", `(${tokenOr(token, whole)})`]);
  }

  const doFetch = (tok) => supaFetch(`/rest/v1/pairs${qs(pairs)}`, {
    token: tok, service, prefer: "count=exact",
  });
  let r = await doFetch(token);
  // A stale/expired optional Bearer token must not break public reads: if
  // PostgREST rejects it (401), retry once as anon (RLS still gates rows).
  if (!r.ok && r.status === 401 && token && !service) r = await doFetch(undefined);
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

module.exports = { queryPairs, SELECT, searchOr, wholeWordOr, tokenOr, sanitizeTerm, segmentations, MAX_QUERY_LENGTH, LESSONS };
