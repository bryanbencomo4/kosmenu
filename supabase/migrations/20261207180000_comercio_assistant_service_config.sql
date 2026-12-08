-- Additive per-commerce assistant config for non-food templates (Spa first).
-- Defaults keep existing restaurants on the classic food chatbot path.
-- Rollback: 20261207180000_comercio_assistant_service_config.rollback.sql

alter table public.comercios
  add column if not exists assistant_operation_template text null;

alter table public.comercios
  add column if not exists assistant_custom_instructions text null;

alter table public.comercios
  add column if not exists assistant_welcome_message text null;

alter table public.comercios
  add column if not exists assistant_enabled_components jsonb null;

comment on column public.comercios.assistant_operation_template is
  'Optional operation template independent of categoria. NULL or restaurant = classic food chatbot. spa = services demo (no bookings).';

comment on column public.comercios.assistant_custom_instructions is
  'Owner-authored bot instructions for Spa (and future service templates). Platform rails do not invent or replace this text. NULL = none.';

comment on column public.comercios.assistant_welcome_message is
  'Optional web chatbot welcome for non-restaurant templates. NULL = default restaurant welcome copy.';

comment on column public.comercios.assistant_enabled_components is
  'JSON array of allowlisted assistant component keys (business_info, catalog, hours, whatsapp, human_contact, appointment_request). NULL = restaurant defaults.';

alter table public.comercios
  drop constraint if exists comercios_assistant_operation_template_chk;

alter table public.comercios
  add constraint comercios_assistant_operation_template_chk
  check (
    assistant_operation_template is null
    or assistant_operation_template in ('restaurant', 'spa')
  );

alter table public.comercios
  drop constraint if exists comercios_assistant_custom_instructions_len_chk;

alter table public.comercios
  add constraint comercios_assistant_custom_instructions_len_chk
  check (
    assistant_custom_instructions is null
    or char_length(assistant_custom_instructions) <= 800
  );

alter table public.comercios
  drop constraint if exists comercios_assistant_welcome_message_len_chk;

alter table public.comercios
  add constraint comercios_assistant_welcome_message_len_chk
  check (
    assistant_welcome_message is null
    or char_length(assistant_welcome_message) <= 280
  );

-- Format guard only: must be a JSON array when present.
-- Allowlisted keys are enforced in application code (assistant-service-config).
alter table public.comercios
  drop constraint if exists comercios_assistant_enabled_components_array_chk;

alter table public.comercios
  add constraint comercios_assistant_enabled_components_array_chk
  check (
    assistant_enabled_components is null
    or jsonb_typeof(assistant_enabled_components) = 'array'
  );

-- Existing RLS on comercios (member select / admin update) covers these columns.
-- No backfill: NULL keeps prior restaurant behaviour.
