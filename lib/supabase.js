"use strict";
/** Supabase REST (PostgREST + Auth) client helpers for serverless functions.
 *
 *  Security model:
 *  - User requests are forwarded with the caller's own JWT, so PostgreSQL
 *    RLS decides what each user can see/change. The frontend never holds
 *    the service_role key.
 *  - SUPABASE_SERVICE_ROLE_KEY is used ONLY here, server-side, for admin
 *    operations that were already authorized (role check below) and for
 *    aggregate counts. It must be set in the Vercel project env, never in
 *    client code or git.
 *  Env is read per-request so tests can point at a mock server.
 */
const { ApiError } = require("./http");

function env() {
  return {
    url: (process.env.SUPABASE_URL || "").replace(/\/$/, ""),
    anonKey: process.env.SUPABASE_ANON_KEY || "",
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  };
}

function requireSupabase() {
  const e = env();
  if (!e.url || !e.anonKey) throw new ApiError(503, "Supabase ulanmagan: SUPABASE_URL / SUPABASE_ANON_KEY kerak (docs/DEPLOYMENT.md)");
  return e;
}

async function supaFetch(path, { method = "GET", token, service = false, body, prefer } = {}) {
  const e = requireSupabase();
  if (service && !e.serviceKey) {
    // Fail loudly: silently degrading admin/service calls to the anon key
    // produces misleading counts and false-success mutations.
    throw new ApiError(503, "SUPABASE_SERVICE_ROLE_KEY sozlanmagan — server sozlamalarini tekshiring");
  }
  const key = service ? e.serviceKey : e.anonKey;
  const headers = {
    apikey: key,
    Authorization: `Bearer ${token || key}`,
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (prefer) headers.Prefer = prefer;
  let resp;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    resp = await fetch(`${e.url}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    throw new ApiError(502, "Ma’lumotlar bazasiga ulanib bo‘lmadi");
  } finally {
    clearTimeout(timer);
  }
  const text = await resp.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  return { status: resp.status, ok: resp.ok, data, headers: resp.headers };
}

function bearerToken(req) {
  const h = (req.headers && req.headers.authorization) || "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : null;
}

/** Resolve the caller from their Supabase access token. Throws 401. */
async function requireUser(req) {
  const token = bearerToken(req);
  if (!token) throw new ApiError(401, "Avval tizimga kiring");
  const r = await supaFetch("/auth/v1/user", { token });
  if (!r.ok || !r.data || !r.data.id) {
    throw new ApiError(401, "Sessiya eskirgan yoki noto‘g‘ri. Qayta kiring.");
  }
  return { user: r.data, token };
}

async function getProfile(userId, token, { service = false } = {}) {
  const r = await supaFetch(
    `/rest/v1/profiles?select=*&id=eq.${encodeURIComponent(userId)}`,
    { token, service },
  );
  if (!r.ok) throw new ApiError(502, "Profilni olib bo‘lmadi");
  return Array.isArray(r.data) && r.data.length ? r.data[0] : null;
}

/** Server-side admin authorization check. Always required for /api/admin/*. */
async function requireAdmin(req) {
  const { user, token } = await requireUser(req);
  const profile = await getProfile(user.id, token);
  if (!profile || profile.role !== "admin") throw new ApiError(403, "Bu amal uchun admin huquqi kerak");
  return { user, token, profile };
}

/** Build a PostgREST query string from [key, value] pairs (values pre-encoded by URLSearchParams).
 *  Repeated keys are appended (not overwritten) so callers can send several
 *  AND-ed `or=(...)` groups for multi-keyword search. */
function qs(pairs) {
  const p = new URLSearchParams();
  for (const [k, v] of pairs) if (v !== undefined && v !== null && v !== "") p.append(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Exact row count for a table/filter via PostgREST count=exact + limit=0. */
async function countRows(table, filters = [], { service = true } = {}) {
  const r = await supaFetch(`/rest/v1/${table}${qs(filters.concat([["limit", 0]]))}`, {
    service, prefer: "count=exact",
  });
  if (!r.ok) throw new ApiError(502, "Ma’lumotlarni hisoblab bo‘lmadi");
  const cr = r.headers && r.headers.get ? r.headers.get("content-range") : null;
  const m = cr && /\/(?:\*|(\d+))\s*$/.exec(cr);
  return m && m[1] !== undefined ? Number(m[1]) : (Array.isArray(r.data) ? r.data.length : 0);
}

/** Map a pairs row to the public API shape (adds `checked`, aliases audio).
 *  Legacy aliases (zh_hans/text_x/text_y/source_text/pending_id) mirror the
 *  old local-server shapes so the not-yet-migrated frontend keeps working
 *  during the transition; new code should use zh/uz/source/id. */
function mapPair(r) {
  // Imported corpus rows (submitted_by/reviewed_by null, ids 1–10000) have no
  // audio_url in the DB, but their mp3 files exist in the repo (audio/uzhz-######.mp3,
  // served locally or via the GitHub raw fallback in site/app.js). Synthesize the
  // path so every imported row gets a working "Tinglash" button in production.
  // User-submitted rows have no mp3 file and stay null (frontend falls back to TTS).
  const idNum = Number(r.id);
  // reviewed_by is intentionally NOT part of the condition: an imported row an
  // admin retracts (reject) and re-approves gets reviewed_by set, but its mp3
  // file still exists — submitted_by == null is what marks an import.
  const importedAudio = !r.audio_url && !r.audio && r.submitted_by == null
    && Number.isInteger(idNum) && idNum >= 1 && idNum <= 10000
    ? `audio/uzhz-${String(idNum).padStart(6, "0")}.mp3`
    : null;
  return {
    ...r,
    checked: Boolean(r.reviewed_by),
    audio: r.audio_url || r.audio || importedAudio,
    zh_hans: r.zh,
    text_x: r.zh,
    text_y: r.uz,
    source_text: r.source,
    pending_id: r.id,
  };
}

module.exports = { env, requireSupabase, supaFetch, bearerToken, requireUser, getProfile, requireAdmin, qs, countRows, mapPair };
