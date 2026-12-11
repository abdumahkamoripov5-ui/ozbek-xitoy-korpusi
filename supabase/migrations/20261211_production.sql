-- =====================================================================
-- Migration: schema v1 -> production v2 (2026-12-11)
-- Run in Supabase SQL Editor on EXISTING projects (fresh installs should
-- run supabase/schema.sql instead). Idempotent: safe to re-run.
-- NON-DESTRUCTIVE: no tables/columns are dropped, no rows are deleted.
-- Before running on production: take a backup (Dashboard > Database >
-- Backups, or `scripts/import_to_supabase.py --backup-only` style export
-- via Table Editor > Export). See docs/DEPLOYMENT.md.
-- =====================================================================

create extension if not exists pg_trgm;

-- ---- helper functions (same definitions as schema.sql) ----
create or replace function public.is_privileged()
returns boolean language sql security definer set search_path = public as $$
    select public.is_admin()
        or auth.role() = 'service_role'
        or (auth.uid() is null and current_user not in ('authenticator'));
$$;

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

-- ---- profiles: add updated_at, stronger guards ----
alter table public.profiles add column if not exists updated_at timestamptz not null default now();
update public.profiles set updated_at = created_at where updated_at is null;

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
drop trigger if exists touch_profiles on public.profiles;
create trigger touch_profiles before update on public.profiles
    for each row execute function public.touch_updated_at();

-- ---- pairs: new columns ----
alter table public.pairs add column if not exists zh_norm     text;
alter table public.pairs add column if not exists pinyin_norm text;
alter table public.pairs add column if not exists uz_norm     text;
alter table public.pairs add column if not exists audio_url   text;
alter table public.pairs add column if not exists target_word text;
alter table public.pairs add column if not exists updated_at  timestamptz not null default now();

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

-- Backfill normalized columns (fires normalize_pair_trg; status unchanged,
-- so guard_pair below does not block this).
update public.pairs set zh = zh;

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
drop trigger if exists touch_pairs on public.pairs;
create trigger touch_pairs before update on public.pairs
    for each row execute function public.touch_updated_at();

-- Extra integrity checks (existing rows already satisfy these in v1 data;
-- guarded so a re-run never fails on constraint-exists).
do $$
begin
    begin
        alter table public.pairs add constraint pairs_rejected_needs_reason
            check (status <> 'rejected' or (reject_reason is not null and reviewed_by is not null and reviewed_at is not null));
    exception when duplicate_object then null;
    end;
    begin
        alter table public.pairs add constraint pairs_pending_not_reviewed
            check (status <> 'pending' or reviewed_by is null);
    exception when duplicate_object then null;
    end;
    begin
        alter table public.pairs add constraint pairs_domain_check
            check (domain is null or domain in (
                'kundalik','oila_shaxsiy','talim','ish_kasb','biznes_savdo',
                'qurilish_texnika','sogliq','sayohat_transport','qishloq_xojaligi',
                'madaniyat_jamiyat','ovqat_uy','tabiat_obhavo'));
    exception when duplicate_object then null;
    end;
end $$;

-- ---- audit_logs / reports / corpus_sources / user_activity ----
create table if not exists public.audit_logs (
    id             bigint generated always as identity primary key,
    actor_id       uuid references public.profiles (id),
    action         text not null check (action in ('pair.approved', 'pair.rejected', 'pair.created', 'report.created', 'report.resolved')),
    pair_id        bigint references public.pairs (id) on delete set null,
    target_user_id uuid references public.profiles (id),
    metadata       jsonb not null default '{}'::jsonb,
    created_at     timestamptz not null default now()
);
create or replace function public.log_pair_review()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
        insert into public.audit_logs (actor_id, action, pair_id, metadata)
        values (coalesce(new.reviewed_by, auth.uid()), 'pair.' || new.status, new.id,
                jsonb_build_object('status', new.status,
                                   'reject_reason', new.reject_reason,
                                   'previous_status', old.status));
    end if;
    return new;
end; $$;
drop trigger if exists log_pair_review_trg on public.pairs;
create trigger log_pair_review_trg after update on public.pairs
    for each row execute function public.log_pair_review();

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

create table if not exists public.user_activity (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references public.profiles (id) on delete cascade,
    event      text not null check (length(event) between 1 and 80),
    created_at timestamptz not null default now()
);

-- ---- indexes (replaces the v1 raw-zh dedup index) ----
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

-- ---- statistics RPC (same definition as schema.sql) ----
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
                               where status = 'approved' and domain is not null group by domain) s), '{}'::jsonb)
    );
$$;

-- ---- RLS (drop-and-recreate = exact v2 policy set) ----
alter table public.audit_logs     enable row level security;
alter table public.reports        enable row level security;
alter table public.corpus_sources enable row level security;
alter table public.user_activity  enable row level security;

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

drop policy if exists "profiles: admin delete" on public.profiles;
create policy "profiles: admin delete" on public.profiles for delete
    to authenticated using (public.is_admin());

drop policy if exists "audit: admin read" on public.audit_logs;
create policy "audit: admin read" on public.audit_logs for select
    to authenticated using (public.is_admin());

drop policy if exists "reports: insert own" on public.reports;
create policy "reports: insert own" on public.reports for insert
    to authenticated with check (reporter_id = auth.uid());
drop policy if exists "reports: own or admin read" on public.reports;
create policy "reports: own or admin read" on public.reports for select
    to authenticated using (reporter_id = auth.uid() or public.is_admin());
drop policy if exists "reports: admin update" on public.reports;
create policy "reports: admin update" on public.reports for update
    to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "sources: public read" on public.corpus_sources;
create policy "sources: public read" on public.corpus_sources for select
    to anon, authenticated using (true);
drop policy if exists "sources: admin write" on public.corpus_sources;
create policy "sources: admin write" on public.corpus_sources for insert
    to authenticated with check (public.is_admin());
drop policy if exists "sources: admin update" on public.corpus_sources;
create policy "sources: admin update" on public.corpus_sources for update
    to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "activity: own insert" on public.user_activity;
create policy "activity: own insert" on public.user_activity for insert
    to authenticated with check (user_id = auth.uid());
drop policy if exists "activity: own or admin read" on public.user_activity;
create policy "activity: own or admin read" on public.user_activity for select
    to authenticated using (user_id = auth.uid() or public.is_admin());

-- ---- grants ----
revoke all on public.profiles from anon;
grant select on public.pairs to anon;
grant select, insert, update on public.reports to authenticated;
grant select on public.corpus_sources to anon, authenticated;
grant insert, update on public.corpus_sources to authenticated;
grant select, insert on public.user_activity to authenticated;
grant select on public.audit_logs to authenticated;
grant all on public.profiles, public.pairs, public.audit_logs,
             public.reports, public.corpus_sources, public.user_activity
    to service_role;
revoke all on function public.stats_overview() from public;
grant execute on function public.stats_overview() to anon, authenticated, service_role;
