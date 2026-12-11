-- =====================================================================
-- O'zbekcha <-> Xitoycha parallel korpus — Supabase schema (PRODUCTION v2)
-- Fresh install: SQL Editor -> New query -> run this whole file.
-- Existing (v1) projects: run supabase/migrations/20261211_production.sql
-- instead (idempotent, non-destructive). See docs/DEPLOYMENT.md.
-- =====================================================================

create extension if not exists pg_trgm;

-- ============================ helpers ============================
create or replace function public.is_admin()
returns boolean language sql security definer
set search_path = public
as $$ select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'); $$;

-- Privileged DB contexts: admin JWT, service_role JWT, or direct SQL-editor
-- (postgres) connections. PostgREST app traffic always runs as
-- 'authenticator' with a JWT role, so this cannot be forged by API users.
create or replace function public.is_privileged()
returns boolean language sql security definer set search_path = public as $$
    select public.is_admin()
        or auth.role() = 'service_role'
        or (auth.uid() is null and current_user not in ('authenticator'));
$$;

-- Normalization (mirrors lib/validate.js + scripts/import_to_supabase.py)
create or replace function public.normalize_zh(t text)
returns text language sql immutable as $$
    select regexp_replace(lower(coalesce(t, '')), '[\s，。？！、；：,.?!;:]', '', 'g');
$$;

create or replace function public.normalize_uz(t text)
returns text language sql immutable as $$
    select regexp_replace(
        translate(lower(coalesce(t, '')), 'ʻʼ‘’`´', ''''''),
        '\s+', ' ', 'g');
$$;

create or replace function public.normalize_pinyin(t text)
returns text language sql immutable as $$
    select regexp_replace(
        translate(lower(coalesce(t, '')),
          'āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ',
          'aaaaeeeeiiiioooouuuuuuuu'),
        '\s+', ' ', 'g');
$$;

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

-- ============================ profiles ============================
create table if not exists public.profiles (
    id          uuid primary key references auth.users (id) on delete cascade,
    name        text not null default '' check (length(name) <= 120),
    email       text not null unique check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    occupation  text check (occupation is null or length(occupation) <= 80),
    role        text not null default 'user' check (role in ('user', 'admin')),
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

drop trigger if exists touch_profiles on public.profiles;
create trigger touch_profiles before update on public.profiles
    for each row execute function public.touch_updated_at();

-- Role/email can be changed only by an admin (or service_role, auth.uid() null).
create or replace function public.guard_profile_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if not public.is_privileged() then
        if new.role  is distinct from old.role  then raise exception 'role faqat admin tomonidan o''zgartiriladi'; end if;
        if new.email is distinct from old.email then raise exception 'email faqat admin tomonidan o''zgartiriladi'; end if;
    end if;
    return new;
end; $$;

drop trigger if exists guard_role on public.profiles;
create trigger guard_role before update on public.profiles
    for each row execute function public.guard_profile_change();

-- Auto-create profile on signup (name/occupation from auth metadata).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    insert into public.profiles (id, name, email, occupation)
    values (
        new.id,
        coalesce(new.raw_user_meta_data ->> 'name', ''),
        coalesce(new.email, ''),
        nullif(new.raw_user_meta_data ->> 'occupation', '')
    ) on conflict (id) do nothing;
    return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- ============================ pairs ============================
create table if not exists public.pairs (
    id             bigint generated always as identity primary key,
    zh             text not null check (zh ~ '[一-鿿]' and length(zh) between 1 and 500),
    zh_seg         text,
    zh_norm        text,
    pinyin         text default '' check (length(coalesce(pinyin, '')) <= 500),
    pinyin_norm    text,
    uz             text not null check (length(btrim(uz)) between 1 and 1000),
    uz_norm        text,
    hsk            integer check (hsk is null or hsk between 1 and 3),
    domain         text check (domain is null or domain in (
                       'kundalik','oila_shaxsiy','talim','ish_kasb','biznes_savdo',
                       'qurilish_texnika','sogliq','sayohat_transport','qishloq_xojaligi',
                       'madaniyat_jamiyat','ovqat_uy','tabiat_obhavo')),
    target_word    text,
    source         text not null check (length(btrim(source)) between 1 and 300),
    license        text not null default 'CC BY 4.0' check (length(license) between 1 and 200),
    audio_url      text,
    status         text not null default 'pending'
                   check (status in ('pending', 'approved', 'rejected')),
    reject_reason  text check (reject_reason is null or length(btrim(reject_reason)) > 0),
    submitted_by   uuid references public.profiles (id),
    reviewed_by    uuid references public.profiles (id),
    reviewed_at    timestamptz,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),
    check (status <> 'pending'  or reviewed_by is null),
    check (status <> 'rejected' or (reject_reason is not null and reviewed_by is not null and reviewed_at is not null))
);

-- Normalized fields are always recomputed server-side (clients cannot forge them).
create or replace function public.normalize_pair()
returns trigger language plpgsql as $$
begin
    new.zh_norm     := public.normalize_zh(new.zh);
    new.uz_norm     := public.normalize_uz(new.uz);
    new.pinyin_norm := public.normalize_pinyin(new.pinyin);
    return new;
end; $$;

drop trigger if exists normalize_pair_trg on public.pairs;
create trigger normalize_pair_trg before insert or update on public.pairs
    for each row execute function public.normalize_pair();

drop trigger if exists touch_pairs on public.pairs;
create trigger touch_pairs before update on public.pairs
    for each row execute function public.touch_updated_at();

-- Status transitions / reviewer fields: admin or service_role only.
-- A normal user can never approve (or re-wire) their own submission.
create or replace function public.guard_pair_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare privileged boolean := public.is_privileged();
begin
    if not privileged then
        if new.status        is distinct from old.status        then raise exception 'status faqat admin tomonidan o''zgartiriladi'; end if;
        if new.reviewed_by   is distinct from old.reviewed_by   then raise exception 'reviewed_by faqat admin tomonidan o''rnatiladi'; end if;
        if new.reviewed_at   is distinct from old.reviewed_at   then raise exception 'reviewed_at faqat admin tomonidan o''rnatiladi'; end if;
        if new.reject_reason is distinct from old.reject_reason then raise exception 'reject_reason faqat admin tomonidan o''rnatiladi'; end if;
        if new.submitted_by  is distinct from old.submitted_by  then raise exception 'submitted_by o''zgartirib bo''lmaydi'; end if;
    end if;
    return new;
end; $$;

drop trigger if exists guard_pair on public.pairs;
create trigger guard_pair before update on public.pairs
    for each row execute function public.guard_pair_change();

-- ============================ audit_logs ============================
create table if not exists public.audit_logs (
    id             bigint generated always as identity primary key,
    actor_id       uuid references public.profiles (id),
    action         text not null check (action in ('pair.approved', 'pair.rejected', 'pair.created', 'report.created', 'report.resolved')),
    pair_id        bigint references public.pairs (id) on delete set null,
    target_user_id uuid references public.profiles (id),
    metadata       jsonb not null default '{}'::jsonb,
    created_at     timestamptz not null default now()
);

-- Single audit source: fires for API (service_role) and direct-Supabase updates alike.
create or replace function public.log_pair_review()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
        insert into public.audit_logs (actor_id, action, pair_id, metadata)
        values (
            coalesce(new.reviewed_by, auth.uid()),
            'pair.' || new.status,
            new.id,
            jsonb_build_object('status', new.status,
                               'reject_reason', new.reject_reason,
                               'previous_status', old.status)
        );
    end if;
    return new;
end; $$;

drop trigger if exists log_pair_review_trg on public.pairs;
create trigger log_pair_review_trg after update on public.pairs
    for each row execute function public.log_pair_review();

-- ============================ reports ============================
create table if not exists public.reports (
    id          bigint generated always as identity primary key,
    pair_id     bigint not null references public.pairs (id) on delete cascade,
    reporter_id uuid references public.profiles (id),
    reason      text not null check (length(btrim(reason)) between 1 and 500),
    status      text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);
drop trigger if exists touch_reports on public.reports;
create trigger touch_reports before update on public.reports
    for each row execute function public.touch_updated_at();

-- ============================ corpus_sources ============================
create table if not exists public.corpus_sources (
    id         bigint generated always as identity primary key,
    name       text not null unique,
    license    text not null,
    url        text,
    notes      text,
    created_at timestamptz not null default now()
);
insert into public.corpus_sources (name, license, url, notes) values
    ('AI sintetik (HSK 3.0 so‘zlari asosida)', 'AI sintetik matn (so‘zlar ro‘yxati: HSK University, CC BY 4.0)', null, 'data/corpus.jsonl importi; reviewed_by=null, checked emas'),
    ('HSK University word list', 'CC BY 4.0', 'https://hskuniversity.com', 'GF 0025-2021, HSK 3.0 1-3 bandi')
on conflict (name) do nothing;

-- ============================ user_activity (minimal) ============================
create table if not exists public.user_activity (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references public.profiles (id) on delete cascade,
    event      text not null check (length(event) between 1 and 80),
    created_at timestamptz not null default now()
);

-- ============================ indexes ============================
-- Duplicate guard on the NORMALIZED Chinese text (pending/approved only).
drop index if exists public.pairs_zh_dedup;
create unique index if not exists pairs_zh_norm_dedup
    on public.pairs (zh_norm) where status in ('pending', 'approved') and zh_norm is not null;

create index if not exists pairs_status_hsk_idx    on public.pairs (status, hsk);
create index if not exists pairs_status_domain_idx on public.pairs (status, domain);
create index if not exists pairs_submitter_idx     on public.pairs (submitted_by, created_at desc);
create index if not exists pairs_created_idx       on public.pairs (created_at desc);
create index if not exists pairs_zh_trgm_idx       on public.pairs using gin (zh gin_trgm_ops);
create index if not exists pairs_zhseg_trgm_idx    on public.pairs using gin (zh_seg gin_trgm_ops);
create index if not exists pairs_uznorm_trgm_idx   on public.pairs using gin (uz_norm gin_trgm_ops);
create index if not exists pairs_pinnorm_trgm_idx  on public.pairs using gin (pinyin_norm gin_trgm_ops);
create index if not exists audit_pair_idx          on public.audit_logs (pair_id, created_at desc);
create index if not exists reports_status_idx      on public.reports (status, created_at desc);

-- ============================ statistics RPC ============================
-- One definition of "counts" for /api/stats (public aggregates only).
create or replace function public.stats_overview()
returns jsonb language sql security definer stable set search_path = public as $$
    select jsonb_build_object(
        'total_approved', (select count(*) from public.pairs where status = 'approved'),
        'total_pending',  (select count(*) from public.pairs where status = 'pending'),
        'total_rejected', (select count(*) from public.pairs where status = 'rejected'),
        'checked',        (select count(*) from public.pairs where status = 'approved' and reviewed_by is not null),
        'with_audio',     (select count(*) from public.pairs where status = 'approved' and audio_url is not null),
        'users',          (select count(*) from public.profiles),
        'by_hsk', coalesce((select jsonb_object_agg('HSK ' || hsk, c) from (
                               select hsk, count(*) c from public.pairs
                               where status = 'approved' and hsk is not null group by hsk) s), '{}'::jsonb),
        'by_domain', coalesce((select jsonb_object_agg(domain, c) from (
                               select domain, count(*) c from public.pairs
                               where status = 'approved' and domain is not null group by domain) s), '{}'::jsonb),
        'total_unchecked', (select count(*) from public.pairs where status = 'approved' and reviewed_by is null),
        'unique_words', (select count(distinct w) from public.pairs p
                               cross join lateral unnest(regexp_split_to_array(coalesce(p.zh_seg, ''), '\s+')) as t(w)
                               where p.status = 'approved' and w <> ''),
        'top_zh', coalesce((select jsonb_agg(item order by c desc) from (
                               select jsonb_build_object('word', w, 'count', c) as item, c from (
                                   select w, count(*)::int as c from public.pairs p
                                   cross join lateral unnest(regexp_split_to_array(coalesce(p.zh_seg, ''), '\s+')) as t(w)
                                   where p.status = 'approved' and w <> '' group by w order by c desc limit 15) ranked) s), '[]'::jsonb),
        'top_uz', coalesce((select jsonb_agg(item order by c desc) from (
                               select jsonb_build_object('word', w, 'count', c) as item, c from (
                                   select w, count(*)::int as c from public.pairs p
                                   cross join lateral unnest(regexp_split_to_array(coalesce(p.uz_norm, ''), '[^a-z'']+')) as t(w)
                                   where p.status = 'approved' and length(w) >= 2 group by w order by c desc limit 15) ranked) s), '[]'::jsonb),
        'by_month', coalesce((select jsonb_agg(item order by m) from (
                               select jsonb_build_object('month', m, 'count', c) as item, m, c from (
                                   select to_char(date_trunc('month', created_at), 'YYYY-MM') as m, count(*)::int as c
                                   from public.pairs
                                   where status = 'approved' and created_at >= date_trunc('month', now()) - interval '5 months'
                                   group by 1) ranked) s), '[]'::jsonb),
        'top_contributors', coalesce((select jsonb_agg(item order by c desc) from (
                               select jsonb_build_object('name', nm, 'count', c) as item, c from (
                                   select coalesce(nullif(pr.name, ''), 'Foydalanuvchi') as nm, count(*)::int as c
                                   from public.pairs p join public.profiles pr on pr.id = p.submitted_by
                                   where p.submitted_by is not null group by nm, pr.id order by c desc limit 10) ranked) s), '[]'::jsonb)
    );
$$;

-- ============================ RLS ============================
alter table public.profiles      enable row level security;
alter table public.pairs         enable row level security;
alter table public.audit_logs    enable row level security;
alter table public.reports       enable row level security;
alter table public.corpus_sources enable row level security;
alter table public.user_activity enable row level security;

-- profiles: own read/update; insert only via signup trigger; delete admin.
drop policy if exists "profiles: own or admin read" on public.profiles;
create policy "profiles: own or admin read" on public.profiles for select
    to authenticated using (auth.uid() = id or public.is_admin());
drop policy if exists "profiles: own update" on public.profiles;
create policy "profiles: own update" on public.profiles for update
    to authenticated using (auth.uid() = id) with check (auth.uid() = id);
drop policy if exists "profiles: admin delete" on public.profiles;
create policy "profiles: admin delete" on public.profiles for delete
    to authenticated using (public.is_admin());

-- pairs: guests see approved only; users see approved + own; insert own pending only.
drop policy if exists "pairs: public approved read" on public.pairs;
create policy "pairs: public approved read" on public.pairs for select
    to anon using (status = 'approved');
drop policy if exists "pairs: approved/own/admin read" on public.pairs;
create policy "pairs: approved/own/admin read" on public.pairs for select
    to authenticated using (status = 'approved' or submitted_by = auth.uid() or public.is_admin());
drop policy if exists "pairs: insert own pending" on public.pairs;
create policy "pairs: insert own pending" on public.pairs for insert
    to authenticated
    with check (status = 'pending' and submitted_by = auth.uid() and reviewed_by is null);
drop policy if exists "pairs: admin update" on public.pairs;
create policy "pairs: admin update" on public.pairs for update
    to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "pairs: admin delete" on public.pairs;
create policy "pairs: admin delete" on public.pairs for delete
    to authenticated using (public.is_admin());

revoke all on public.profiles from anon;
revoke update on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (name, occupation) on public.profiles to authenticated;

-- audit_logs: admin read only; writes come from triggers / service_role.
drop policy if exists "audit: admin read" on public.audit_logs;
create policy "audit: admin read" on public.audit_logs for select
    to authenticated using (public.is_admin());

-- reports: reporter inserts own; reporter reads own; admin reads/updates all.
drop policy if exists "reports: insert own" on public.reports;
create policy "reports: insert own" on public.reports for insert
    to authenticated with check (reporter_id = auth.uid());
drop policy if exists "reports: own or admin read" on public.reports;
create policy "reports: own or admin read" on public.reports for select
    to authenticated using (reporter_id = auth.uid() or public.is_admin());
drop policy if exists "reports: admin update" on public.reports;
create policy "reports: admin update" on public.reports for update
    to authenticated using (public.is_admin()) with check (public.is_admin());

-- corpus_sources: public read, admin write.
drop policy if exists "sources: public read" on public.corpus_sources;
create policy "sources: public read" on public.corpus_sources for select
    to anon, authenticated using (true);
drop policy if exists "sources: admin write" on public.corpus_sources;
create policy "sources: admin write" on public.corpus_sources for insert
    to authenticated with check (public.is_admin());
drop policy if exists "sources: admin update" on public.corpus_sources;
create policy "sources: admin update" on public.corpus_sources for update
    to authenticated using (public.is_admin()) with check (public.is_admin());

-- user_activity: own insert/read; admin read.
drop policy if exists "activity: own insert" on public.user_activity;
create policy "activity: own insert" on public.user_activity for insert
    to authenticated with check (user_id = auth.uid());
drop policy if exists "activity: own or admin read" on public.user_activity;
create policy "activity: own or admin read" on public.user_activity for select
    to authenticated using (user_id = auth.uid() or public.is_admin());

-- ============================ grants ============================
grant select, insert, update, delete on public.pairs to authenticated;

grant select on public.audit_logs to authenticated;
grant select, insert, update on public.reports to authenticated;
grant select on public.corpus_sources to anon, authenticated;
grant insert, update on public.corpus_sources to authenticated;
grant select, insert on public.user_activity to authenticated;

grant usage, select on all sequences in schema public to authenticated;
grant usage, select on all sequences in schema public to anon;

-- service_role (server-side only) bypasses RLS but still needs privileges.
grant all on public.profiles, public.pairs, public.audit_logs,
             public.reports, public.corpus_sources, public.user_activity
    to service_role;

revoke all on function public.stats_overview() from public;
grant execute on function public.stats_overview() to anon, authenticated, service_role;

-- ============================ Birinchi admin ============================
-- 1) Saytda ro‘yxatdan o‘ting. 2) SQL Editor:
--    update public.profiles set role = 'admin' where email = 'sizning@email.uz';
