# Backend audit (2026-12-11)

Audit of the repository as found, before the production backend rewrite.
Severity: **C**ritical / **H**igh / **M**edium / **L**ow.

## Architecture as found

| Piece | As found |
|---|---|
| Production hosting | Vercel **static** deploy from a generated flat copy (`scripts/prepare_vercel.py` → `vercel-deploy/`). No serverless functions, no API routes. |
| "Backend" | `scripts/server.py` — a local-only Python `http.server` persisting to JSON files (`data/users.json`, `sessions.json`, `pending.jsonl`…). It cannot run on Vercel. |
| Database | Supabase schema existed (`supabase/schema.sql` v1) but the deployed site used it inconsistently: the frontend queried `pairs` directly and loaded **all** approved rows in one `.select("*")`. |
| Auth | Three parallel modes in `site/app.js`: Supabase Auth, local Python server, and a browser demo (`localStorage`, SHA-256(salt+pw)). The production deploy silently fell back to demo when the Supabase env vars were absent at build time. |

## Findings

### Critical

1. **No production API.** `/api/pairs`, `/api/auth/*`, `/api/admin/*` only existed
   in the local Python server. On Vercel they 404'd, and the frontend silently
   downgraded submissions to `localStorage` ("only in this browser") — user
   contributions were lost and admins never saw them.
   → Fixed: Vercel serverless functions in `api/` delegating to Supabase
   (user JWT forwarded so RLS applies; admin mutations server-checked).
2. **Silent demo-mode fallback in production builds.**
   `prepare_vercel.py` wrote an empty `config.js` when env vars were missing
   and reported success. A misconfigured deploy looked fine but had fake auth.
   → Fixed: `--strict` (used by the root `vercel.json` build and recommended
   for flat deploys) fails the build with exit 2 instead.
3. **Local server bootstrap = first user is admin** (`scripts/server.py`),
   password change without the current password, no rate limiting, no body
   size limit, no security headers. Acceptable for localhost dev, dangerous
   if ever exposed. → Kept strictly as a local-dev tool (docstring warning,
   rate limits, body limit, headers added); production auth is Supabase Auth.

### High

4. **Unbounded data loading.** Frontend loaded the entire `pairs` table
   (10k rows) per session and computed stats client-side. → Server-side
   search with pagination/filters (`GET /api/pairs`) and a single SQL
   `stats_overview()` RPC behind `GET /api/stats`.
5. **Weak duplicate guard.** V1 unique index was on raw `zh`, so
   `我是学生。` and `我是学生` both passed. → Normalized `zh_norm`
   (whitespace + punctuation stripped, computed by DB trigger) with a
   partial unique index over pending/approved, plus a pre-check in the API.
6. **No audit trail.** Admin approve/reject left no record of who moderated
   what. → `audit_logs` table + `log_pair_review` trigger (covers API and
   direct-Supabase admin actions), admin read-only RLS.
7. **Missing indexes for search.** Full-text-ish search (zh / pinyin / uz)
   had no supporting indexes. → `pg_trgm` GIN indexes on normalized columns,
   composite `(status, hsk|domain)` indexes, `(submitted_by, created_at)`.

### Medium

8. **RLS gaps in v1 schema:** guests (`anon`) had no read policy at all
   (public search impossible without a login); no `updated_at`; no length or
   domain CHECK constraints; `profiles` email could be changed by its owner;
   status transitions were protected only by the update policy, not by a
   trigger (defense in depth). → v2 schema/migration address all of these;
   `guard_pair_change` trigger makes status/reviewer fields admin-only even
   if policies are loosened later.
9. **No `audio_url` / `target_word` columns** in DB (audio was reconstructed
   from the row id in JS). → Columns added; import fills `audio_url`,
   imported rows remain `reviewed_by = null` ⇒ `checked = false` (honest:
   AI-generated, not human-verified).
10. **`.gitignore` gaps:** `.env*`, `.vercel/`, `node_modules/`, backup
    exports were not ignored. → Added (`.env.example` explicitly allowed).
11. **No tests, no API contract.** → `tests/` (node:test against an
    in-memory Supabase mock + Python unit tests for the importer) and
    `docs/API.md` as the contract for the frontend work.
12. **`scripts/prepare_vercel.py` dropped the admin UI** and wrote no
    security headers. → Flat deploy now includes `admin.html/js`, `api/`,
    `lib/`, `package.json`, and CSP/nosniff/frame headers.

### Low / notes

13. Local server session cookie had no `Secure` flag handling (fine on
    http://localhost; flagged in code comments as dev-only).
14. `site/config.js` is generated and gitignored — correct, but with flat
    deploys the anon key is baked in at build time, so **key rotation
    requires a rebuild**. Root-mode deploys read Vercel env at build time
    via `scripts/write_config.mjs --strict`.
15. In-memory rate limiting in serverless functions is per-instance and
    best-effort only; hard quotas belong in Vercel Firewall / Upstash
    (see `docs/DEPLOYMENT.md`).
16. No tracked secrets were found in the repo (only a README mention of
    `service_role` as a warning). `data/users.json`, `sessions.json`,
    `.admin_token` exist locally but are gitignored and untracked.

## What was deliberately NOT changed

- `site/*` frontend (another agent owns it) — backend contract is frozen in
  `docs/API.md`; a working tree deletion of `site/style.css` was left alone.
- Data files (`data/corpus.jsonl` 10 000 rows, audio, HSK lists) — untouched.
  The importer reads them read-only and backs up before writing anything.
- `scripts/server.py` endpoints — kept for local development with hardening,
  clearly marked dev-only.

## Residual risks / next steps for the owner

1. Real-project RLS verification is still required (run the checklist in
   `docs/DEPLOYMENT.md` against the actual Supabase project with anon /
   user / admin roles) — automated tests use a mock, not live Postgres.
2. Email confirmation + SMTP must be enabled in the Supabase dashboard for
   register/reset to work end-to-end (settings, not code).
3. Decide where audio lives long-term (currently GitHub raw fallback);
   Supabase Storage or a CDN is the production-grade option.
4. Add distributed rate limiting (Upstash) when traffic grows.
