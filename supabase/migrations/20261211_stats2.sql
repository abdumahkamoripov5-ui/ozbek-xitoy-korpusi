-- =====================================================================
-- Migration: stats_overview v3 (top words, monthly dynamics, contributors)
-- Additive only: replaces the stats_overview() function definition.
-- Safe to re-run. Run in Supabase SQL Editor on existing projects.
-- (Fresh installs already get this from supabase/schema.sql.)
-- =====================================================================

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

revoke all on function public.stats_overview() from public;
grant execute on function public.stats_overview() to anon, authenticated, service_role;
