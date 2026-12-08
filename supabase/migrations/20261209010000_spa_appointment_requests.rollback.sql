drop function if exists public.spa_confirm_appointment_request(uuid, uuid, text, uuid);
drop index if exists public.spa_appointment_notifications_appt_idx;
drop index if exists public.spa_appointment_requests_comercio_created_idx;
drop index if exists public.spa_appointment_requests_comercio_status_idx;
drop table if exists public.spa_appointment_notifications;
drop table if exists public.spa_appointment_requests;
