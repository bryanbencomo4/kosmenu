-- PREVIEW BOOTSTRAP ONLY — twin of 20261210010000_spa_appointment_p0_history_reminders.sql
-- Do not run against production.

alter table public.spa_appointment_requests
  add column if not exists buffer_minutes integer null
    check (buffer_minutes is null or (buffer_minutes >= 0 and buffer_minutes <= 120));

alter table public.spa_appointment_requests
  add column if not exists decision_history jsonb not null default '[]'::jsonb;

create unique index if not exists spa_appointment_notifications_idempotent_idx
  on public.spa_appointment_notifications (appointment_id, event_type);

create table if not exists public.spa_appointment_reminder_jobs (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null
    references public.spa_appointment_requests (id) on delete cascade,
  comercio_id uuid not null references public.comercios (id) on delete cascade,
  remind_at timestamptz not null,
  offset_minutes integer not null
    check (offset_minutes >= 15 and offset_minutes <= 10080),
  template_key text not null,
  idempotency_key text not null,
  channel text not null default 'sim'
    check (channel in ('sim', 'whatsapp', 'email')),
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'skipped', 'cancelled', 'failed')),
  body text not null default '',
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint spa_appointment_reminder_jobs_idempotency_unique unique (idempotency_key)
);

create index if not exists spa_appointment_reminder_jobs_due_idx
  on public.spa_appointment_reminder_jobs (status, remind_at)
  where status = 'pending';

alter table public.spa_appointment_reminder_jobs enable row level security;

revoke all on table public.spa_appointment_reminder_jobs from public;
revoke all on table public.spa_appointment_reminder_jobs from anon;
revoke all on table public.spa_appointment_reminder_jobs from authenticated;
grant select, insert, update, delete on table public.spa_appointment_reminder_jobs to service_role;

alter table public.comercios
  add column if not exists spa_reminder_settings jsonb null;
