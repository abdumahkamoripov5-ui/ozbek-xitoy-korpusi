-- =====================================================================
-- Favorites/collections + pairs insert hardening + target_word index.
-- Run in Supabase SQL Editor (idempotent, non-destructive).
-- Until this is applied, /api/favorites + /api/collections answer
-- 503 TABLE_MISSING and the frontend silently uses localStorage instead.
-- =====================================================================

-- ============================ collections ============================
create table if not exists public.collections (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references public.profiles (id) on delete cascade,
    name       text not null check (length(btrim(name)) between 1 and 80),
    created_at timestamptz not null default now(),
    unique (user_id, name)
);

-- ============================ favorites ============================
create table if not exists public.favorites (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references public.profiles (id) on delete cascade,
    pair_id    bigint not null references public.pairs (id) on delete cascade,
    collection text check (collection is null or length(btrim(collection)) between 1 and 80),
    note       text check (note is null or length(note) <= 300),
    created_at timestamptz not null default now(),
    unique (user_id, pair_id)
);
create index if not exists favorites_user_idx on public.favorites (user_id, created_at desc);
create index if not exists collections_user_idx on public.collections (user_id, created_at asc);

alter table public.collections enable row level security;
alter table public.favorites   enable row level security;

drop policy if exists "collections: own all" on public.collections;
create policy "collections: own all" on public.collections
    for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "favorites: own all" on public.favorites;
create policy "favorites: own all" on public.favorites
    for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.collections, public.favorites to authenticated;
grant all on public.collections, public.favorites to service_role;

-- ============================ pairs insert hardening ============================
-- Direct PostgREST inserts (anon key + user JWT) must not be able to forge
-- server-computed fields (zh_seg/target_word/audio_url) or pre-set review
-- metadata; the /api/pairs path (service role after validation) is unaffected
-- because service_role bypasses RLS. DB CHECKs already bound lengths/enums;
-- the HTML checks below close the remaining gap for direct inserts.
drop policy if exists "pairs: insert own pending" on public.pairs;
create policy "pairs: insert own pending" on public.pairs for insert
    to authenticated
    with check (
        status = 'pending'
        and submitted_by = auth.uid()
        and reviewed_by is null
        and reviewed_at is null
        and reject_reason is null
        and zh_seg is null
        and target_word is null
        and audio_url is null
    );

alter table public.pairs drop constraint if exists pairs_zh_no_html;
alter table public.pairs add constraint pairs_zh_no_html
    check (zh !~ '<\s*/?\s*[A-Za-z]') not valid;
alter table public.pairs drop constraint if exists pairs_uz_no_html;
alter table public.pairs add constraint pairs_uz_no_html
    check (uz !~ '<\s*/?\s*[A-Za-z]') not valid;

-- Lesson filter (?lesson=) matches on target_word.
create index if not exists pairs_target_word_idx on public.pairs (target_word);
