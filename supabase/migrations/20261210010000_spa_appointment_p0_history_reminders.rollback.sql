-- Rollback for 20261210010000_spa_appointment_p0_history_reminders.sql
-- Does not drop spa_appointment_requests / notifications base tables.

drop table if exists public.spa_appointment_reminder_jobs;

drop index if exists public.spa_appointment_notifications_idempotent_idx;

alter table public.spa_appointment_requests
  drop column if exists decision_history;

alter table public.spa_appointment_requests
  drop column if exists buffer_minutes;

alter table public.comercios
  drop column if exists spa_reminder_settings;
