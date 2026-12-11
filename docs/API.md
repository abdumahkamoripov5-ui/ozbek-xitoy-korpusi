# Production API contract (frontend ↔ backend)

Base URL: same origin as the site (`/api/...`). JSON everywhere.
Error shape: `{ "ok": false, "error": "<Uzbek message>", "code"?: "..." }`.
Success shape: `{ "ok": true, ... }` (see per-endpoint).

## Authentication

The SPA authenticates with **Supabase Auth** via the `@supabase/supabase-js`
client using the *public* anon key from `site/config.js`
(`window.SUPABASE_URL`, `window.SUPABASE_ANON_KEY`):

- `supabase.auth.signUp / signInWithPassword / signOut / resetPasswordForEmail / updateUser`

API endpoints never accept passwords-as-identity: the client sends the
Supabase access token as `Authorization: Bearer <access_token>` and the
server forwards that JWT to Postgres, so **RLS is the security boundary**.

The `/api/auth/*` endpoints below are a convenience wrapper over the same
Supabase Auth REST API (useful for non-browser clients and tests). They are
optional for the SPA.

> Demo/localStorage login must never be used in production: with no
> Supabase config the build now fails (`--strict`) rather than shipping a
> fake-auth site.

## Endpoints

### `GET /api/health`
```json
{ "ok": true, "mode": "production", "supabase_configured": true,
  "service_role_configured": true, "time": "2026-..." }
```
Note: the old local-server probe treated any `ok:true` here as "local API".
Use `mode === "production"` to distinguish.

### `GET /api/pairs` — public search (approved only)
Query: `q` (zh / pinyin / uz / zh_seg), `whole=1`, `hsk=1..3`,
`domain` (one of the 12), `checked=1`, `page` (1-based, default 1),
`limit` (default 50, max 100), `sort` (`id`|`-id`|`created_at`|`-created_at`).
Optional `Authorization` header: forwarded to RLS (logged-in users still
only *search* approved rows here; their own pending rows are in
`/api/my/contributions`).

```json
{ "ok": true,
  "data": [ { "id": 1, "zh": "我是学生。", "zh_seg": "我 是 学生", "pinyin": "...",
              "uz": "Men talabaman.", "hsk": 1, "domain": "talim",
              "source": "...", "license": "CC BY 4.0", "status": "approved",
              "checked": false, "reviewed_by": null, "audio": "audio/uzhz-000001.mp3",
              "audio_url": "audio/uzhz-000001.mp3", "target_word": "学生",
              "created_at": "..." } ],
  "pagination": { "page": 1, "limit": 50, "total": 10000, "total_pages": 200 } }
```
`checked` is derived server-side (`reviewed_by != null`) — imported AI rows
are `checked:false`, admin-approved user submissions are `checked:true`.

### `GET /api/pairs/:id`
Approved: anyone. Pending/rejected: submitter or admin only (RLS). 404 otherwise.

### `POST /api/pairs` — submit a pair (auth required)
Body: `{ zh (or text_x/zh_hans), uz (or text_y), pinyin?, domain|genre,
hsk?, source, license? }`. Server validates: Han character present, uz and
source non-empty, domain in the 12-value list, hsk 1–3, no HTML tags,
length limits. `submitted_by`/`status` are forced server-side
(body values ignored). Duplicate normalized zh → `409` with `code:"23505"`.
Success: `202 { ok:true, status:"pending", pair:{...} }`.
If `pinyin` is omitted the server generates it (`pinyin-pro`).

### `GET /api/my/contributions?page=&limit=` (auth)
Caller's rows, all statuses, newest first. Same row shape as pairs.

### `GET /api/stats` — public aggregate stats (single SQL source of truth)
```json
{ "ok": true, "stats": { "total_approved": 10000, "total_pending": 3,
  "total_rejected": 1, "checked": 12, "with_audio": 9998, "users": 40,
  "by_hsk": {"HSK 1": 2266, ...}, "by_domain": {"talim": 1234, ...} } }
```

### Admin (all require a verified admin JWT server-side; 401 anon / 403 non-admin)

Note: the standalone `site/admin.html` token form is **local-server only**
(it uses the dev server's `X-Admin-Token`) and is not shipped in the Vercel
build (`scripts/prepare_vercel.py`). In production, moderation happens in
the in-app admin view with the admin's Supabase JWT — no admin token is
ever shipped to the browser. The panel has an always-visible overview strip
(pending/approved/checked/users + pending badge on the queue tab) fed by
`GET /api/admin/stats`. Pretty admin link: **`/admin`** in production
(Vercel rewrite → app with `?view=admin`; signed-out visitors are sent to
login first and land on the panel after sign-in) and locally
(`scripts/server.py` answers `/admin` with a redirect to `/site/?view=admin`).
`#admin` hash works as an in-page alias.
| Endpoint | Notes |
|---|---|
| `GET /api/admin/pending?page=&limit=` | queue, oldest first |
| `GET /api/admin/pairs?status=&q=&hsk=&domain=&...` | all statuses |
| `POST /api/admin/pairs/:id/approve` | sets `status=approved, reviewed_by, reviewed_at`, clears `reject_reason`; audit row via DB trigger; from pending or rejected only (409 otherwise) |
| `POST /api/admin/pairs/:id/reject` | body `{reject_reason}` **required**; from pending or approved (retracting an approved row removes it from public search); 409 if already rejected |
| `PATCH /api/admin/pairs/:id` | edits content only (`zh, uz, pinyin, domain, hsk, source, license`; same validation as submission, `zh_seg` recomputed); status/submitted_by/reviewed_* in the body are ignored; zh_norm collision with another pending/approved row → 409 |
| `GET /api/admin/users?page=&limit=` | profiles incl. email (admin only) |
| `PATCH /api/admin/users/:id {role}` | `role` ∈ `user`\|`admin`; cannot demote yourself or the last admin (400); 404 unknown user |
| `GET /api/admin/stats` | pending/approved/rejected/checked/users/admins |

### Auth wrapper (optional for the SPA)
| Endpoint | Notes |
|---|---|
| `POST /api/auth/register {name,email,password,occupation?}` | delegates to Supabase signup; `201 {needs_email_confirmation, user, session?}`; 409 if email taken |
| `POST /api/auth/login {email,password}` | `200 {user, profile, session:{access_token,refresh_token,expires_at}}`; generic 401 message |
| `POST /api/auth/logout` | invalidates caller session (scope=local) |
| `GET /api/auth/me` | `{user:{id,email}, profile}` from JWT |
| `PATCH /api/auth/profile {name?,occupation?}` | only these fields; `role/email/id` in body → 400; DB trigger also blocks self-promotion |
| `POST /api/auth/password {password}` | min 8 chars; changed via Supabase Auth |
| `POST /api/auth/reset-request {email}` | always generic 200 message; redirect must be allow-listed in Supabase dashboard |

## Data model (row shape returned everywhere)

`id, zh, zh_seg, pinyin, uz, hsk, domain, source, license, status,
checked (derived), audio (=audio_url), audio_url, target_word,
submitted_by, reviewed_by, reviewed_at, reject_reason?, created_at, updated_at`
(plus `zh_norm/uz_norm/pinyin_norm` when present in the select — treat them
as internal; clients must not depend on them.)

### `GET /soz/:word` — crawlable word page (HTML, no auth)
Server-rendered page per word (rewrite to `/api/word?word=:word`): HSK level,
pinyin, up to 20 approved example sentences (zh + pinyin + uz + audio), canonical
URL and JSON-LD `DefinedTerm` for search engines. Unknown words → `404` +
`noindex`. The SPA search also accepts shareable links: `/?q=<word>&whole=1`.

### `GET /sitemap.xml` — search-engine sitemap (XML, no auth)
Home page + one `/soz/<word>` URL per HSK 1–3 word (2 194 URLs), generated from
`lib/hsk_words.json`. Cached `public, max-age=86400`. Referenced from
`robots.txt` (`Sitemap:` line). Submit it once in Google Search Console and
Yandex Webmaster after adding the site property there.

## Rate limits (per instance, best-effort)

auth-sensitive 10/min/IP, pairs write 30/min/IP, profile write 30/min/IP,
admin write 120/min/IP → `429` with Uzbek message. For hard quotas use
Vercel Firewall / Upstash in front of `/api/*` (see DEPLOYMENT.md).
