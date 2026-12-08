-- Spa appointment REQUESTS (not auto-booking).
-- Merchant confirms/rejects/proposes; bot must never claim confirmed before that.
-- Do not apply in production until Bitech authorizes.
-- Rollback: 20261209010000_spa_appointment_requests.rollback.sql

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

-- Overlap of confirmed slots is enforced in application code (see spa-appointments.ts).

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

comment on table public.spa_appointment_requests is
  'Spa cita REQUESTS: pending until merchant confirms. Not restaurant orders.';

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

-- Atomic confirm (advisory lock + overlap). Preview twin: 21-spa-confirm-appointment-atomic.sql
create or replace function public.spa_confirm_appointment_request(
  p_appointment_id uuid,
  p_comercio_id uuid,
  p_merchant_note text default null,
  p_decided_by uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.spa_appointment_requests%rowtype;
  v_start timestamptz;
  v_end timestamptz;
  v_clash boolean;
  v_note text;
begin
  perform pg_advisory_xact_lock(hashtext(p_comercio_id::text));

  select *
    into v_row
  from public.spa_appointment_requests
  where id = p_appointment_id
    and comercio_id = p_comercio_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if v_row.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'already_cancelled');
  end if;

  if v_row.status = 'confirmed' then
    return jsonb_build_object(
      'ok', true,
      'appointment', to_jsonb(v_row),
      'idempotent', true
    );
  end if;

  v_start := v_row.preferred_start_at;
  v_end := coalesce(
    v_row.preferred_end_at,
    v_row.preferred_start_at
      + make_interval(mins => coalesce(v_row.duration_minutes, 60))
  );

  select exists (
    select 1
    from public.spa_appointment_requests o
    where o.comercio_id = p_comercio_id
      and o.status = 'confirmed'
      and o.id <> v_row.id
      and o.preferred_start_at < v_end
      and coalesce(
        o.preferred_end_at,
        o.preferred_start_at
          + make_interval(mins => coalesce(o.duration_minutes, 60))
      ) > v_start
  )
  into v_clash;

  if v_clash then
    return jsonb_build_object('ok', false, 'error', 'slot_unavailable');
  end if;

  v_note := nullif(btrim(coalesce(p_merchant_note, '')), '');
  if v_note is not null then
    v_note := left(v_note, 500);
  end if;

  update public.spa_appointment_requests
  set
    status = 'confirmed',
    merchant_note = v_note,
    decided_at = now(),
    decided_by = p_decided_by,
    updated_at = now()
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'appointment', to_jsonb(v_row)
  );
end;
$$;

revoke all on function public.spa_confirm_appointment_request(uuid, uuid, text, uuid) from public;
revoke all on function public.spa_confirm_appointment_request(uuid, uuid, text, uuid) from anon;
revoke all on function public.spa_confirm_appointment_request(uuid, uuid, text, uuid) from authenticated;
grant execute on function public.spa_confirm_appointment_request(uuid, uuid, text, uuid) to service_role;
