-- Messages from signed-in users to the admin (profile panel -> admin "Xabarlar" tab).
-- Access only through the API (service role); RLS on, no policies, like site_settings.
create table if not exists public.user_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 5 and 1000),
  status text not null default 'open' check (status in ('open', 'read', 'closed')),
  created_at timestamptz not null default now()
);
create index if not exists user_messages_status_idx on public.user_messages (status, created_at desc);
alter table public.user_messages enable row level security;
