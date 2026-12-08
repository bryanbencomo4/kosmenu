-- PREVIEW BOOTSTRAP ONLY
-- Twin of 20261209010000_spa_appointment_requests.sql
-- Do not run against production (qqhberaayhohxlbbhdyi).

create table if not exists public.spa_appointment_requests (
  id uuid primary key default gen_random_uuid(),
  comercio_id uuid not null references public.comercios (id) on delete cascade,
  service_product_id uuid null,
  service_name text not null,
  preferred_start_at timestamptz not null,
  preferred_end_at timestamptz null,
  duration_minutes integer null
    check (duration_minutes is null or (duration_minutes >= 15 and duration_minutes <= 480)),
  customer_name text not null,
  customer_phone text null,
  customer_email text null,
  customer_notes text null,
  consumer_session_id text null,
  status text not null default 'pending'
    check (status in (
      'pending',
      'confirmed',
      'rejected',
      'reschedule_proposed',
      'cancelled'
    )),
  proposed_start_at timestamptz null,
  proposed_end_at timestamptz null,
  merchant_note text null,
  decided_at timestamptz null,
  decided_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint spa_appointment_requests_service_name_nonempty
    check (length(btrim(service_name)) > 0),
  constraint spa_appointment_requests_customer_name_nonempty
    check (length(btrim(customer_name)) > 0),
  constraint spa_appointment_requests_preferred_window
    check (
      preferred_end_at is null
      or preferred_end_at > preferred_start_at
    ),
  constraint spa_appointment_requests_proposed_window
    check (
      proposed_end_at is null
      or (
        proposed_start_at is not null
        and proposed_end_at > proposed_start_at
      )
    )
);

create index if not exists spa_appointment_requests_comercio_status_idx
  on public.spa_appointment_requests (comercio_id, status, preferred_start_at);

create index if not exists spa_appointment_requests_comercio_created_idx
  on public.spa_appointment_requests (comercio_id, created_at desc);

-- Overlap of confirmed slots enforced in application code.

create table if not exists public.spa_appointment_notifications (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null
    references public.spa_appointment_requests (id) on delete cascade,
  comercio_id uuid not null references public.comercios (id) on delete cascade,
  channel text not null default 'sim'
    check (channel in ('sim', 'whatsapp', 'email')),
  event_type text not null,
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'failed', 'skipped')),
  recipient text null,
  body text not null default '',
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists spa_appointment_notifications_appt_idx
  on public.spa_appointment_notifications (appointment_id, created_at desc);

alter table public.spa_appointment_requests enable row level security;
alter table public.spa_appointment_notifications enable row level security;

revoke all on table public.spa_appointment_requests from public;
revoke all on table public.spa_appointment_requests from anon;
revoke all on table public.spa_appointment_requests from authenticated;
revoke all on table public.spa_appointment_notifications from public;
revoke all on table public.spa_appointment_notifications from anon;
revoke all on table public.spa_appointment_notifications from authenticated;

grant select, insert, update, delete on table public.spa_appointment_requests to service_role;
grant select, insert, update, delete on table public.spa_appointment_notifications to service_role;
