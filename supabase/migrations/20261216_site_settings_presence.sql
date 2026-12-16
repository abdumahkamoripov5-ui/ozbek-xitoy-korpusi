-- =====================================================================
-- Site maintenance switch and admin presence.
--  * profiles.last_seen_at: updated by /api/auth/heartbeat while a user is
--    signed in (drives the admin Online/Offline status and last activity).
--  * site_settings: key/value table; key 'maintenance' holds the switch the
--    admin turns on/off in the admin panel ("Sayt holati").
-- Run once in Supabase SQL Editor (idempotent).
-- =====================================================================

alter table public.profiles add column if not exists last_seen_at timestamptz;

create table if not exists public.site_settings (
    key        text primary key,
    value      jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
);

-- RLS on with no policies: only the service key (used by the API) can read or write.
alter table public.site_settings enable row level security;

insert into public.site_settings (key, value)
values ('maintenance', '{"enabled": false, "message": "Hozircha texnik ishlar olib borilmoqda. Noqulayliklar uchun uzr so‘raymiz."}')
on conflict (key) do nothing;
