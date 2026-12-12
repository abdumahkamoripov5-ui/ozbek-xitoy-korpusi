"use strict";
/** Shared HTTP helpers for Vercel serverless functions.
 *  Node.js >= 18 (global fetch) assumed. No secrets are ever logged:
 *  log lines contain only event name, route kind and status code.
 */

class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || null;
  }
}

const MAX_BODY_BYTES = 64 * 1024; // pairs/auth payloads are small by design

function allowedOrigins() {
  const extra = (process.env.ALLOWED_ORIGINS || "")
    .split(",").map(s => s.trim()).filter(Boolean);
  return new Set([
    "https://ozbek-xitoy-korpusi.vercel.app",
    "http://localhost:3000",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    ...extra,
  ]);
}

function setSecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  res.setHeader("Cache-Control", "no-store");
}

function sendJson(res, status, obj, opts = {}) {
  const body = JSON.stringify(obj);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (opts.cache) res.setHeader("Cache-Control", opts.cache);
  res.setHeader("Content-Length", Buffer.byteLength(body));
  res.end(body);
}

function sendError(res, err) {
  if (err instanceof ApiError) {
    sendJson(res, err.status, { ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) });
  } else {
    console.error(JSON.stringify({ event: "api_error", name: err && err.name, message: String(err && err.message || err).slice(0, 200) }));
    sendJson(res, 500, { ok: false, error: "Server xatosi. Iltimos, keyinroq urinib ko‘ring." });
  }
}

async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null && req.body !== "") {
    if (typeof req.body === "string") {
      if (Buffer.byteLength(req.body) > MAX_BODY_BYTES) throw new ApiError(413, "So‘rov hajmi juda katta");
      try { return JSON.parse(req.body); } catch { throw new ApiError(400, "JSON o‘qib bo‘lmadi"); }
    }
    return req.body; // Vercel may pre-parse the body
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new ApiError(413, "So‘rov hajmi juda katta");
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf-8")); }
  catch { throw new ApiError(400, "JSON o‘qib bo‘lmadi"); }
}

/* In-memory per-instance rate limiter.
 * NOTE: serverless instances are ephemeral, so this is a best-effort guard
 * against bursts from one IP, not a distributed quota. For hard quotas put
 * Vercel Firewall / Upstash RateLimit in front (see docs/DEPLOYMENT.md). */
const buckets = new Map();
function rateLimit(req, bucket, limit, windowMs = 60_000) {
  const ip = (req.headers && (req.headers["x-forwarded-for"] || "").split(",")[0].trim())
    || (req.socket && req.socket.remoteAddress) || "unknown";
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  if (buckets.size > 5000) { // bound memory under varied-IP abuse
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }
  const cur = buckets.get(key);
  if (!cur || cur.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  cur.count += 1;
  if (cur.count > limit) {
    console.warn(JSON.stringify({ event: "rate_limit", bucket }));
    throw new ApiError(429, "Juda ko‘p so‘rov. Bir daqiqadan keyin urinib ko‘ring.");
  }
}

/** Wrap a handler: CORS + preflight + method check + typed errors. */
function handler(methods, fn, opts = {}) {
  return async (req, res) => {
    setSecurityHeaders(res);
    const origin = req.headers && req.headers.origin;
    if (origin && allowedOrigins().has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", methods.join(", ") + ", OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Max-Age", "86400");
    }
    if (req.method === "OPTIONS") { res.statusCode = 204; res.end(); return; }
    if (!methods.includes(req.method)) {
      sendJson(res, 405, { ok: false, error: "Metod qo‘llab-quvvatlanmaydi" });
      return;
    }
    try {
      if (opts.rateLimit) rateLimit(req, opts.rateLimit.bucket, opts.rateLimit.limit);
      await fn(req, res);
    } catch (err) {
      sendError(res, err);
    }
  };
}

/** First value when a query param arrives repeated (?q=a&q=b). */
function firstParam(v) { return Array.isArray(v) ? v[0] : v; }

function pagination(req, { defLimit = 50, maxLimit = 100 } = {}) {
  const q = req.query || {};
  let page = parseInt(firstParam(q.page), 10);
  if (Number.isNaN(page)) page = 1;
  if (page < 1 || page > 100000) throw new ApiError(400, "Sahifa raqami noto‘g‘ri");
  let limit = parseInt(firstParam(q.limit), 10) || defLimit;
  limit = Math.min(Math.max(1, limit), maxLimit);
  return { page, limit, offset: (page - 1) * limit };
}

module.exports = { ApiError, handler, sendJson, sendError, readJsonBody, pagination, rateLimit, firstParam, MAX_BODY_BYTES };
