-- ===========================================================================
-- Cook mode timer alarms on a locked phone (Web Push)
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it does:
--   1. Adjusts active_timers (the table already exists, unused until now):
--        - step_n may be empty, for "+ Timer" timers that aren't on a step;
--        - adds label (what the notification says), heads_up_sent_at (so the
--          2-minute heads-up goes once) and fired_at;
--        - status may also be 'sending' while the alarm is on its way.
--      Each row is one running timer on one phone. The app adds a row when a
--      timer starts and deletes it when you pause, cancel or tap "Got it",
--      which is how a pending alarm is cancelled.
--   2. Turns on two Supabase extensions: pg_cron (runs a job every minute)
--      and pg_net (lets that job call an Edge Function).
--   3. Makes a random password for that job, kept in Supabase Vault, and a
--      check the Edge Function uses to make sure the call really came from
--      the job. Nobody needs to copy it anywhere.
--   4. Schedules the job: every minute it calls the timer-push Edge Function,
--      which sends the alarms and heads-ups due in the next minute.
--
-- Safe to run again: it replaces what it made before instead of doubling up.
-- ===========================================================================

-- 1. active_timers ------------------------------------------------------------
alter table active_timers alter column step_n drop not null;
alter table active_timers add column if not exists label text not null default 'Timer';
alter table active_timers add column if not exists heads_up_sent_at timestamptz;
alter table active_timers add column if not exists fired_at timestamptz;
alter table active_timers add column if not exists created_at timestamptz not null default now();
alter table active_timers drop constraint if exists active_timers_status_check;
alter table active_timers add constraint active_timers_status_check
  check (status in ('running', 'sending', 'fired', 'cancelled'));
create index if not exists active_timers_due on active_timers (ends_at) where status = 'running';
-- The "own timers" rule (each person sees and changes only their own rows) already exists.

-- 2. Extensions ---------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 3. The job's password, and the check -----------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'timer_push_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'timer_push_secret',
                                'Lets the every-minute job call the timer-push Edge Function');
  end if;
end $$;

-- $1 is the password the job sent. (Writing "secret" here would mean vault's own "secret" column.)
create or replace function public.timer_push_secret_ok(secret text) returns boolean
language sql security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'timer_push_secret' and decrypted_secret = $1);
$$;
revoke all on function public.timer_push_secret_ok(text) from public, anon, authenticated;
grant execute on function public.timer_push_secret_ok(text) to service_role;

-- 4. Every minute -------------------------------------------------------------
select cron.unschedule(jobid) from cron.job where jobname = 'timer-push';
select cron.schedule(
  'timer-push',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://igamqvhcpcfuszqbrnne.supabase.co/functions/v1/timer-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-timer-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'timer_push_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 70000
  );
  $job$
);
