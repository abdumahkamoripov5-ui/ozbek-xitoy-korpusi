-- =====================================================================
-- Widen the audit_logs action enum so admin content edits and role
-- changes can be audited (handlers already write these rows best-effort;
-- until this runs they are silently skipped by the CHECK constraint).
-- Run in Supabase SQL Editor (idempotent).
-- =====================================================================

alter table public.audit_logs drop constraint if exists audit_logs_action_check;
alter table public.audit_logs add constraint audit_logs_action_check
    check (action in (
        'pair.approved', 'pair.rejected', 'pair.created', 'pair.edited',
        'report.created', 'report.resolved',
        'role.changed'
    ));
