-- =====================================================================
-- Optional suggested corrections on reports.
-- Run in Supabase SQL Editor (idempotent). Until applied, POST /api/reports
-- still files the report itself and silently drops the suggestion fields.
-- A suggestion is applied to the corpus pair only when an admin clicks
-- "Tuzatishni qo'llash" in the admin reports queue (PATCH
-- /api/admin/reports/:id {status:"resolved", apply_suggestion:true}).
-- =====================================================================

alter table public.reports
    add column if not exists suggested_zh text
        check (suggested_zh is null or length(btrim(suggested_zh)) between 1 and 500);
alter table public.reports
    add column if not exists suggested_uz text
        check (suggested_uz is null or length(btrim(suggested_uz)) between 1 and 1000);
