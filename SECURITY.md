# Security policy and deployment checklist

## Authentication modes

- Supabase Auth is the only recommended public/production authentication provider.
- The local Python server is for localhost development and moderation workflows only.
- Static demo accounts in browser storage are not real authentication and must not protect private data.

## Protected local files

The local server must never expose account/session/admin state through its static file handler:
- data/users.json
- data/sessions.json
- data/.admin_token
- data/pending.jsonl
- data/rejected.jsonl
- data/additions.jsonl

Keep these files out of version control. If any credential or admin token was ever committed, rotate it; deleting it from the latest commit is not sufficient.

## Credential handling

- Store password hashes using PBKDF2-HMAC-SHA256 with a per-user random salt.
- Store only hashes of random session tokens on the server.
- Use HttpOnly cookies; do not move session credentials into localStorage.
- Never expose Supabase service_role, database passwords, or server secrets to browser code.
- The Supabase anon/publishable key is public by design; RLS is mandatory.

## Before public production

- Deploy over HTTPS and enable email confirmation.
- Review all RLS policies with both anon and authenticated test accounts.
- Ensure only trusted administrators can grant the admin role.
- Configure SMTP/password recovery and verify redirect URLs.
- Add production-grade rate limiting, monitoring, backups, and abuse reporting.
- Do not expose scripts/server.py to the public internet.
- Rotate any credentials that may have been exposed previously.
