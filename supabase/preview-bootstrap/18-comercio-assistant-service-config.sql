-- PREVIEW BOOTSTRAP ONLY
-- Twin of 20261207180000_comercio_assistant_service_config.sql
-- Do not run against production (qqhberaayhohxlbbhdyi).

alter table public.comercios
  add column if not exists assistant_operation_template text null;

alter table public.comercios
  add column if not exists assistant_custom_instructions text null;

alter table public.comercios
  add column if not exists assistant_welcome_message text null;

alter table public.comercios
  add column if not exists assistant_enabled_components jsonb null;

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

alter table public.comercios
  drop constraint if exists comercios_assistant_enabled_components_array_chk;

alter table public.comercios
  add constraint comercios_assistant_enabled_components_array_chk
  check (
    assistant_enabled_components is null
    or jsonb_typeof(assistant_enabled_components) = 'array'
  );
