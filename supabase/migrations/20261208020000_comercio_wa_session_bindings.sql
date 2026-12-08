-- Owner/admin mapping: Wasender sessionId (and optional receptor digits) → comercio.
-- Unique 1:1. Do not apply in production until Bitech authorizes.
-- Rollback: 20261208020000_comercio_wa_session_bindings.rollback.sql

create table if not exists public.comercio_wa_session_bindings (
  comercio_id uuid primary key references public.comercios (id) on delete cascade,
  wasender_session_id text not null,
  receptor_digits text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid null,
  constraint comercio_wa_session_bindings_session_uidx unique (wasender_session_id),
  constraint comercio_wa_session_bindings_session_nonempty
    check (length(btrim(wasender_session_id)) > 0),
  constraint comercio_wa_session_bindings_receptor_digits_format
    check (
      receptor_digits is null
      or receptor_digits ~ '^[0-9]{10,15}$'
    )
);

create unique index if not exists comercio_wa_session_bindings_receptor_uidx
  on public.comercio_wa_session_bindings (receptor_digits)
  where receptor_digits is not null;

comment on table public.comercio_wa_session_bindings is
  'Validated Wasender session / business WA receptor → comercio. Used by spa wa_web_invite; never from consumer fromDigits.';

alter table public.comercio_wa_session_bindings enable row level security;

revoke all on table public.comercio_wa_session_bindings from public;
revoke all on table public.comercio_wa_session_bindings from anon;
revoke all on table public.comercio_wa_session_bindings from authenticated;

-- Panel/runtime use the Next.js service role only (no anon/authenticated policies).
grant select, insert, update, delete on table public.comercio_wa_session_bindings to service_role;
