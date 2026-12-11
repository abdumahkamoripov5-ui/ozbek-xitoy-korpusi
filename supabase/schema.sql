-- O'zbekcha <-> Xitoycha parallel korpus — Supabase schema (MVP)
-- Supabase loyihasida: SQL Editor -> New query -> shu faylning mazmunini qo'yib Run qiling.
-- Keyin Table Editor -> pairs -> Import data -> supabase/seed_pairs.csv (10 000 approved gap).

-- ============================ profiles ============================
create table if not exists public.profiles (
    id          uuid primary key references auth.users (id) on delete cascade,
    name        text not null default '',
    email       text not null unique,
    occupation  text,  -- talaba / o'qituvchi / tarjimon ... (ixtiyoriy)
    role        text not null default 'user' check (role in ('user', 'admin')),
    created_at  timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
as $$
    select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin');
$$;

-- Foydalanuvchi rolini o'zi admin qila olmaydi
create or replace function public.guard_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    -- SQL Editor/service-role maintenance has no end-user auth.uid(); browser users cannot reach this path because RLS + column grants apply.
    if new.role is distinct from old.role and auth.uid() is not null and not public.is_admin() then
        raise exception 'role faqat admin tomonidan o''zgartiriladi';
    end if;
    return new;
end;
$$;

drop trigger if exists guard_role on public.profiles;
create trigger guard_role
    before update on public.profiles
    for each row execute function public.guard_role_change();

-- Ro'yxatdan o'tganda profil avtomatik yaratiladi (ism/occupation auth metadata dan)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, name, email, occupation)
    values (
        new.id,
        coalesce(new.raw_user_meta_data ->> 'name', ''),
        coalesce(new.email, ''),
        nullif(new.raw_user_meta_data ->> 'occupation', '')
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- ============================ pairs ============================
create table if not exists public.pairs (
    id             bigint generated always as identity primary key,
    zh             text not null check (zh ~ '[一-鿿]'),
    zh_seg         text,  -- so'zlarga ajratilgan shakl (segmentatsiya)
    pinyin         text default '',
    uz             text not null check (length(btrim(uz)) > 0),
    hsk            integer check (hsk is null or hsk between 1 and 3),
    domain         text,
    source         text not null,
    license        text not null default 'CC BY 4.0',
    status         text not null default 'pending'
                   check (status in ('pending', 'approved', 'rejected')),
    reject_reason  text,
    submitted_by   uuid references public.profiles (id),
    reviewed_by    uuid references public.profiles (id),
    reviewed_at    timestamptz,
    created_at     timestamptz not null default now()
);

-- Takror gapni pending/approved holatda qo'shib bo'lmaydi
create unique index if not exists pairs_zh_dedup
    on public.pairs (zh)
    where status in ('pending', 'approved');

create index if not exists pairs_status_idx on public.pairs (status);
create index if not exists pairs_submitter_idx on public.pairs (submitted_by);

-- Tasdiqlangan yozuvchi checked hisoblanadi (import qilinganlar reviewed_by = null -> tekshirilmagan)
-- checked maydoni alohida ustun emas: status='approved' and reviewed_by is not null.

-- ============================ RLS ============================
alter table public.profiles enable row level security;
alter table public.pairs enable row level security;

drop policy if exists "profiles: own or admin read" on public.profiles;
create policy "profiles: own or admin read"
    on public.profiles for select
    to authenticated
    using (auth.uid() = id or public.is_admin());

drop policy if exists "profiles: own update" on public.profiles;
create policy "profiles: own update"
    on public.profiles for update
    to authenticated
    using (auth.uid() = id)
    with check (auth.uid() = id);

drop policy if exists "pairs: approved/own/admin read" on public.pairs;
create policy "pairs: approved/own/admin read"
    on public.pairs for select
    to authenticated
    using (status = 'approved' or submitted_by = auth.uid() or public.is_admin());

drop policy if exists "pairs: insert own pending" on public.pairs;
create policy "pairs: insert own pending"
    on public.pairs for insert
    to authenticated
    with check (status = 'pending' and submitted_by = auth.uid());

drop policy if exists "pairs: admin update" on public.pairs;
create policy "pairs: admin update"
    on public.pairs for update
    to authenticated
    using (public.is_admin()) with check (public.is_admin());

drop policy if exists "pairs: admin delete" on public.pairs;
create policy "pairs: admin delete"
    on public.pairs for delete
    to authenticated
    using (public.is_admin());

revoke update on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (name, occupation) on public.profiles to authenticated;
grant select, insert, update, delete on public.pairs to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ============================ Birinchi admin ============================
-- 1) Saytda ro'yxatdan o'ting (o'z emailingiz bilan).
-- 2) Quyidagi buyruqni ishga tushiring (emailni o'zingiznikiga almashtiring):
--    update public.profiles set role = 'admin' where email = 'sizning@email.uz';
-- Keyingi adminlar ham shu buyruq bilan qo'shiladi (bir nechta bo'lishi mumkin).
