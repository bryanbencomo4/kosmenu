-- Reversible rollback for comercio assistant service config columns.

alter table public.comercios
  drop constraint if exists comercios_assistant_operation_template_chk;

alter table public.comercios
  drop constraint if exists comercios_assistant_custom_instructions_len_chk;

alter table public.comercios
  drop constraint if exists comercios_assistant_welcome_message_len_chk;

alter table public.comercios
  drop constraint if exists comercios_assistant_enabled_components_array_chk;

alter table public.comercios
  drop column if exists assistant_operation_template;

alter table public.comercios
  drop column if exists assistant_custom_instructions;

alter table public.comercios
  drop column if exists assistant_welcome_message;

alter table public.comercios
  drop column if exists assistant_enabled_components;
