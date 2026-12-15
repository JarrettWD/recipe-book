-- ===========================================================================
-- Code review fixes, round 2 (costs and hardening)
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it changes:
--   1. Daily limits. Adds five numbers to your household, next to the Moose and
--      recipe-idea limits, and one small table that counts today's use:
--        imports (links, text, photos, PDFs opened) ... 40 a day
--        recipes read out of PDFs ..................... 150 a day
--        "where is this from" and its fun fact ........ 60 a day
--        weeknight tagging ............................ 10 a day
--        new fun facts for Spin the globe ............. 40 a day
--      To change one: Table Editor -> households -> type a new number.
--      Counting is one step in the database, so many requests at the same
--      moment can't slip past a limit.
--   2. "Today" for every daily limit follows the family's saved time zone (the
--      one on the planner's Busy nights), not the phone's.
--   3. Family list: editors can still add and rename names, but only the Owner
--      can delete one.
--   4. Phones: only real notification services (Google, Apple, Mozilla,
--      Microsoft) are accepted as a phone's address. Each phone also remembers
--      whether it wants slow-cooker reminders, so turning those off doesn't
--      turn off its kitchen timers.
--   5. Timers can only be for recipes in your own book.
--   6. Slow-cooker reminders remember, for each phone, whether it was really
--      sent, so a failed one can be tried once more.
--
-- No recipes, ratings, plans or lists are changed or deleted. Safe to run again.
-- ===========================================================================

begin;

-- 1. Daily limits ------------------------------------------------------------------
alter table households add column if not exists import_daily_limit integer not null default 40 check (import_daily_limit >= 0);
alter table households add column if not exists pdf_recipe_daily_limit integer not null default 150 check (pdf_recipe_daily_limit >= 0);
alter table households add column if not exists origin_daily_limit integer not null default 60 check (origin_daily_limit >= 0);
alter table households add column if not exists tagging_daily_limit integer not null default 10 check (tagging_daily_limit >= 0);
alter table households add column if not exists fact_daily_limit integer not null default 40 check (fact_daily_limit >= 0);

create table if not exists daily_usage (
  household_id uuid not null references households(id) on delete cascade,
  kind text not null check (kind in ('import', 'pdf_recipe', 'origin', 'tagging', 'fact')),
  day date not null,
  used integer not null default 0,
  primary key (household_id, kind, day)
);
alter table daily_usage enable row level security;
-- (No policies on purpose: only the Edge Functions, with the service key, use it.)

-- 2. Today's date where the family lives ---------------------------------------------
create or replace function public.household_day(p_household uuid) returns date
language plpgsql stable security definer set search_path = public as $$
declare
  tz text;
begin
  select s.time_zone into tz from plan_settings s where s.household_id = p_household;
  return (now() at time zone coalesce(tz, 'UTC'))::date;
exception when invalid_parameter_value then
  return (now() at time zone 'UTC')::date;  -- a time zone nobody knows
end $$;
revoke all on function public.household_day(uuid) from public, anon, authenticated;
grant execute on function public.household_day(uuid) to service_role;

-- Counts one use, if there's any left today. The check and the count are a single step.
create or replace function public.take_daily(p_household uuid, p_kind text)
returns table (allowed boolean, used integer, daily_limit integer)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  lim int;
  n int;
  today date := household_day(p_household);
begin
  select case p_kind
           when 'import' then h.import_daily_limit
           when 'pdf_recipe' then h.pdf_recipe_daily_limit
           when 'origin' then h.origin_daily_limit
           when 'tagging' then h.tagging_daily_limit
           when 'fact' then h.fact_daily_limit
         end
    into lim from households h where h.id = p_household;
  if lim is null then
    return query select false, 0, 0;
    return;
  end if;
  delete from daily_usage d where d.household_id = p_household and d.day < today - 7;
  if lim > 0 then
    insert into daily_usage as u (household_id, kind, day, used) values (p_household, p_kind, today, 1)
    on conflict (household_id, kind, day) do update set used = u.used + 1 where u.used < lim
    returning u.used into n;
  end if;
  return query select n is not null, coalesce(n, lim), lim;
end $$;
revoke all on function public.take_daily(uuid, text) from public, anon, authenticated;
grant execute on function public.take_daily(uuid, text) to service_role;

-- "3 of 5 searches left": the family's day, whatever date the phone sends (p_day isn't used any more).
create or replace function public.ideas_left(p_day date) returns table (used integer, daily_limit integer)
language sql stable security definer set search_path = public as $$
  select coalesce((select u.searches from ideas_usage u where u.household_id = h.id and u.day = household_day(h.id)), 0),
         h.ideas_daily_limit
    from households h
   where h.id = my_household() and my_role() in ('owner', 'editor', 'kid');
$$;

-- 3. Family list: only the Owner deletes a name ---------------------------------------
drop policy if exists "write" on family_members;
drop policy if exists "editors add" on family_members;
create policy "editors add" on family_members for insert
  with check (household_id = my_household() and can_edit());
drop policy if exists "editors change" on family_members;
create policy "editors change" on family_members for update
  using (household_id = my_household() and can_edit())
  with check (household_id = my_household() and can_edit());
drop policy if exists "owner deletes" on family_members;
create policy "owner deletes" on family_members for delete
  using (household_id = my_household() and my_role() = 'owner');

-- 4. Phones ---------------------------------------------------------------------------
alter table push_devices add column if not exists reminders boolean not null default true;

-- The same list is in supabase/functions/timer-push/webpush.ts.
create or replace function public.push_address_ok(address text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(address ~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/', false);
$$;

-- p_reminders: true or false to choose, empty to leave it as it is (on, for a new phone).
drop function if exists public.save_push_device(jsonb);
create or replace function public.save_push_device(sub jsonb, p_reminders boolean default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in first.' using errcode = '42501'; end if;
  if not push_address_ok(sub->>'endpoint') or sub->'keys'->>'p256dh' is null or sub->'keys'->>'auth' is null then
    raise exception 'That isn''t a phone notification address.' using errcode = '22023';
  end if;
  insert into push_devices as d (endpoint, profile_id, subscription, reminders, updated_at)
  values (sub->>'endpoint', auth.uid(),
          jsonb_build_object('endpoint', sub->>'endpoint', 'keys', jsonb_build_object('p256dh', sub->'keys'->>'p256dh', 'auth', sub->'keys'->>'auth')),
          coalesce(p_reminders, true), now())
  on conflict (endpoint) do update
    set reminders = coalesce(p_reminders, case when d.profile_id = excluded.profile_id then d.reminders else true end),
        profile_id = excluded.profile_id, subscription = excluded.subscription, updated_at = now();
end $$;
revoke all on function public.save_push_device(jsonb, boolean) from public, anon;
grant execute on function public.save_push_device(jsonb, boolean) to authenticated;

-- Who in the family has a phone set up for reminders.
create or replace function public.people_with_phones() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct d.profile_id from push_devices d join profiles p on p.id = d.profile_id
  where d.reminders and p.household_id = my_household() and my_role() in ('owner', 'editor', 'kid');
$$;

-- 5. Timers: your own, and only for recipes in your own book -----------------------------
drop policy if exists "own timers" on active_timers;
create policy "own timers" on active_timers for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid()
              and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));

-- 6. Slow-cooker reminders: one line for each dish and phone --------------------------------
-- (endpoint '' = a reminder sent by the job as it was before this change.)
alter table cooker_reminders add column if not exists endpoint text not null default '';
alter table cooker_reminders add column if not exists attempts smallint not null default 1;
alter table cooker_reminders add column if not exists claimed_at timestamptz not null default now();
alter table cooker_reminders alter column sent_at drop not null;  -- empty = not sent yet
alter table cooker_reminders drop constraint if exists cooker_reminders_pkey;
alter table cooker_reminders add primary key (meal_plan_id, endpoint);

-- May this reminder be sent to this phone now? Yes the first time, and once more if that failed.
-- A phone set up long after the others got theirs isn't told: dinner is already cooking.
create or replace function public.claim_cooker_reminder(p_meal uuid, p_endpoint text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  ok boolean;
begin
  insert into cooker_reminders as c (meal_plan_id, endpoint, attempts, claimed_at, sent_at)
  select p_meal, p_endpoint, 1, now(), null
  where not exists (select 1 from cooker_reminders x where x.meal_plan_id = p_meal
                    and (x.endpoint = '' or x.sent_at < now() - interval '10 minutes'))
  on conflict (meal_plan_id, endpoint) do update set attempts = c.attempts + 1, claimed_at = now()
    where c.sent_at is null and c.attempts < 2 and c.claimed_at < now() - interval '45 seconds'
  returning true into ok;
  return coalesce(ok, false);
end $$;
revoke all on function public.claim_cooker_reminder(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_cooker_reminder(uuid, text) to service_role;

commit;

-- Check (should show 5, 1, 3, 1, 1, 3)
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'households'
     and column_name in ('import_daily_limit', 'pdf_recipe_daily_limit', 'origin_daily_limit', 'tagging_daily_limit', 'fact_daily_limit')) as limits,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'daily_usage') as counter,
  (select count(*) from pg_policies where tablename = 'family_members' and policyname in ('editors add', 'editors change', 'owner deletes')) as family_rules,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'push_devices' and column_name = 'reminders') as phones,
  (select count(*) from pg_policies where tablename = 'active_timers' and with_check like '%recipes%') as timers,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'cooker_reminders'
     and column_name in ('endpoint', 'attempts', 'claimed_at')) as reminders;
