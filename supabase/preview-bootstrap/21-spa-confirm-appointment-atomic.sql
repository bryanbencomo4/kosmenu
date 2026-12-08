-- PREVIEW BOOTSTRAP ONLY
-- Atomic Spa appointment confirm (advisory lock + overlap check).
-- Twin of migration snippet; do not run against production.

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
  -- Serialize confirms for this commerce (prevents double-book races).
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
