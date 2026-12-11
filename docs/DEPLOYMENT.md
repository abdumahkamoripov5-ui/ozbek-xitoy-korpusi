# Deployment runbook (production backend)

Architecture: static site + Vercel serverless functions (`api/`) →
Supabase (Postgres + Auth, RLS). The Python `scripts/server.py` is
**local development only** and is not deployed.

## 1. Environment variables

Set in the **Vercel project** (Settings → Environment Variables) and, for
local tooling, in `.env.local` (gitignored; copy `.env.example`):

| Variable | Where | Browser-safe? |
|---|---|---|
| `SUPABASE_URL` | Vercel + local | yes (public) |
| `SUPABASE_ANON_KEY` | Vercel + local | yes (public, RLS-protected) |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel + local import only | **NO — server only, never in frontend/git** |
| `ALLOWED_ORIGINS` | Vercel (optional) | — extra CORS origins |
| `PASSWORD_RESET_REDIRECT_URL` | Vercel (optional) | — must match dashboard allow-list |

## 2. Supabase project setup (one time)

1. Create the project. **Authentication → Providers → Email**: enable;
   keep **Confirm email ON** for production (the signup/reset flows in
   `docs/API.md` handle both states).
2. **Authentication → URL Configuration**: add the production site URL and
   `http://localhost:3000` to Redirect URLs (needed for password reset).
3. Schema:
   - Fresh project → run all of `supabase/schema.sql` in SQL Editor.
   - Existing v1 project → **back up first** (Database → Backups, or export
     `pairs` via Table Editor), then run
     `supabase/migrations/20261211_production.sql` (idempotent,
     non-destructive).
   - **Existing production projects (stats widgets)**: also run
     `supabase/migrations/20261211_stats2.sql` in SQL Editor. It replaces
     `stats_overview()` with the v3 shape (unique_words, top_uz/top_zh,
     by_month, top_contributors). Without it `/api/stats` returns only the
     basic counts and the frontend hides those blocks. Contributor names in
     the public RPC never fall back to email addresses (privacy); the API
     handler sanitizes this too, but apply the migration regardless.
4. Import the corpus (service_role key in env, never committed):
   ```powershell
   python scripts/import_to_supabase.py            # dry-run plan
   python scripts/import_to_supabase.py --apply    # backup -> backups/pairs-<ts>.json, then import
   ```
   Verify afterwards: `select status, count(*) from pairs group by 1;`
   should show 10 000 approved (plus any user submissions), and
   `select count(*) from pairs where reviewed_by is not null;` should be
   the number of genuinely human-reviewed rows only (import sets none).
5. First admin: register on the site with your email, then in SQL Editor:
   ```sql
   update public.profiles set role = 'admin' where email = 'you@example.uz';
   ```

## 3. Deploy to Vercel

Option A — flat prepared deploy (previous workflow, now with API):
```powershell
$env:SUPABASE_URL="https://<ref>.supabase.co"
$env:SUPABASE_ANON_KEY="<anon key>"
python scripts/prepare_vercel.py --strict   # fails loudly if env missing
cd vercel-deploy
vercel deploy --prod --yes --project ozbek-xitoy-korpusi
```
Note: in this mode the anon key is baked into `config.js` at build time —
rotating it requires rebuilding/redeploying.

Option B — repo-root deploy (GitHub-connected): the root `vercel.json`
builds `site/config.js` from the Vercel project env via
`node scripts/write_config.mjs --strict` and rewrites `/` → `/site/index.html`.
No local preparation needed; env changes apply on the next deploy.

Either way also set `SUPABASE_SERVICE_ROLE_KEY` (and optionally
`ALLOWED_ORIGINS`, `PASSWORD_RESET_REDIRECT_URL`) in the Vercel project
env for the serverless functions. The functions read env per-request.

## 4. Post-deploy verification (do not skip)

- [ ] `GET /api/health` → `mode:"production"`, `supabase_configured:true`
- [ ] `GET /api/stats` → `total_approved` matches the DB count
- [ ] `GET /api/pairs?limit=1` as anon → approved rows only, `checked` present
- [ ] Register a test user → confirmation email arrives → login works
- [ ] Password reset email arrives and lands on the site → set new password
- [ ] Submit a test pair → 202 pending; it appears in
      `/api/my/contributions`, **not** in public search
- [ ] As the test user: `GET /api/admin/pending` → 403
- [ ] As admin: approve the test pair → appears in search with
      `checked:true`; reject another with a reason → subtitle shows reason;
      `audit_logs` gained rows for both
- [ ] Direct-Supabase RLS spot checks (Table Editor impersonation or SQL):
  anon role cannot insert; a user cannot update another's profile or set
  their own `role`; a user cannot flip their pending pair to approved.

## 5. Tests

```powershell
npm test                                  # API tests vs in-memory mock (no real Supabase)
python -m unittest tests.test_import -v   # importer unit tests
python scripts/import_to_supabase.py      # importer dry-run against local data
```
Tests never touch a real project. RLS must still be verified on the real
project with the checklist above (§4, last items).

## 6. Operations notes

- **Rate limiting** in the functions is in-memory per instance (best
  effort). For enforceable quotas add Vercel Firewall rules or Upstash
  RateLimit in front of `/api/auth/*` and `POST /api/pairs`.
- **Function count**: Vercel Hobby allows max 12 serverless functions per
  deployment, so all `/api/*` routes live in **one** catch-all function
  (`api/[...route].js`) dispatching to `lib/handlers/*`. Public URLs are
  unchanged (docs/API.md).
- **Logs**: functions log only event names/status codes (never passwords,
  tokens, or keys). Check Vercel → Project → Logs for `api_error` /
  `rate_limit` events; admin actions are in Postgres `audit_logs`.
- **Audio**: still served from the GitHub repo raw URLs (155 MB does not
  fit a Vercel static deploy). Long-term, move `audio/` to Supabase
  Storage / a CDN and set `pairs.audio_url` accordingly.
- **Rollback**: redeploy the previous Vercel deployment; for DB changes,
  migrations are additive — never edit applied migrations, write a new one.
- **Local dev**: `python scripts/server.py 8000` (JSON-file backend, dev
  only) or run the site against a local/remote Supabase via `config.js`
  and `vercel dev` for the serverless functions.
