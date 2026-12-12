"use strict";
/** Server-side validation + normalization for pair submissions.
 *  Mirrors supabase/schema.sql (normalize_zh / normalize_uz / normalize_pinyin)
 *  and scripts/import_to_supabase.py — keep all three in sync. */
const { ApiError } = require("./http");

const DOMAINS = new Set([
  "kundalik", "oila_shaxsiy", "talim", "ish_kasb", "biznes_savdo",
  "qurilish_texnika", "sayohat_transport", "qishloq_xojaligi",
  "sogliq", "madaniyat_jamiyat", "ovqat_uy", "tabiat_obhavo",
]);

const HAN_RE = /[\u4e00-\u9fff]/;
const HTML_RE = /<\s*\/?\s*[a-z][^>]*>?/i; // also catches unterminated tags ("<img src=x")

function normalizeZh(s) {
  return String(s || "").toLowerCase().replace(/[\s，。？！、；：,.?!;:]/g, "");
}

function normalizeUz(s) {
  return String(s || "").toLowerCase()
    .replace(/[ʻʼ‘’`´]/g, "'")
    .replace(/\s+/g, " ").trim();
}

const TONE_MAP = {
  a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", "ü": "ǖǘǚǜ",
};
function normalizePinyin(s) {
  let t = String(s || "").toLowerCase();
  for (const [base, chars] of Object.entries(TONE_MAP)) {
    for (const ch of chars) t = t.split(ch).join(base);
  }
  return t.replace(/\s+/g, " ").trim();
}

/** Query-side pinyin normalization: also accept v / u: for ü. */
function normalizePinyinQuery(s) {
  return normalizePinyin(s).replace(/u:/g, "u").replace(/v/g, "u");
}

function cleanText(value, field, { min = 1, max } = {}) {
  if (value !== undefined && value !== null && typeof value !== "string") {
    throw new ApiError(400, `${field} matn bo‘lishi kerak`);
  }
  const v = String(value ?? "").trim();
  if (v.length < min) throw new ApiError(400, `${field} majburiy`);
  if (max && v.length > max) throw new ApiError(400, `${field} juda uzun (maks ${max} belgi)`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) throw new ApiError(400, `${field} noto‘g‘ri belgilarni o‘z ichiga oladi`);
  if (HTML_RE.test(v)) throw new ApiError(400, `${field} HTML teglarini o‘z ichiga olmaydi`);
  return v;
}

/** Validate a POST /api/pairs body. Throws ApiError(400) with a user message. */
function validatePairInput(body) {
  if (!body || typeof body !== "object") throw new ApiError(400, "Ma’lumot yuborilmadi");
  const zh = cleanText(body.zh ?? body.text_x ?? body.zh_hans, "Xitoycha gap", { max: 500 });
  if (!HAN_RE.test(zh)) throw new ApiError(400, "Xitoycha gapda iyeroglif topilmadi");
  const uz = cleanText(body.uz ?? body.text_y, "O‘zbekcha tarjima", { max: 1000 });
  const source = cleanText(body.source, "Manba", { max: 300 });
  const domainVal = body.domain ?? body.genre ?? "kundalik";
  if (typeof domainVal !== "string") throw new ApiError(400, "Noto‘g‘ri soha qiymati");
  const domainRaw = domainVal.trim();
  if (!DOMAINS.has(domainRaw)) throw new ApiError(400, "Noto‘g‘ri soha qiymati");
  let hsk = body.hsk ?? null;
  if (hsk === "" || hsk === undefined) hsk = null;
  if (hsk !== null) {
    if (typeof hsk === "boolean" || Array.isArray(hsk) || (typeof hsk === "object" && hsk !== null)) {
      throw new ApiError(400, "HSK qiymati 1–3 oraliqda bo‘lsin");
    }
    hsk = Number(hsk);
    if (!Number.isInteger(hsk) || hsk < 1 || hsk > 3) throw new ApiError(400, "HSK qiymati 1–3 oraliqda bo‘lsin");
  }
  const pinyin = body.pinyin ? cleanText(body.pinyin, "Pinyin", { min: 0, max: 500 }) : "";
  const license = body.license ? cleanText(body.license, "Litsenziya", { max: 200 }) : "CC BY 4.0";
  return { zh, uz, source, domain: domainRaw, hsk, pinyin, license };
}

function validateRejectReason(body) {
  const reason = cleanText(body && body.reject_reason, "Rad etish sababi", { max: 500 });
  return reason;
}

function parsePairId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, "Noto‘g‘ri yozuv identifikatori");
  return id;
}

module.exports = {
  DOMAINS, HAN_RE, normalizeZh, normalizeUz, normalizePinyin, normalizePinyinQuery,
  cleanText, validatePairInput, validateRejectReason, parsePairId,
};
