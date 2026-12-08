-- Rollback for 20261208020000_comercio_wa_session_bindings.sql

drop index if exists public.comercio_wa_session_bindings_receptor_uidx;
drop table if exists public.comercio_wa_session_bindings;
