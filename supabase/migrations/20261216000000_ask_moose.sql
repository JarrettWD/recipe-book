-- ===========================================================================
-- Ask Moose: a daily question limit per person
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it adds:
--   1. households.moose_daily_limit: how many questions each person may ask
--      Moose per day (starts at 30).
--      To change it later, run for example:
--        update households set moose_daily_limit = 40;
--   2. moose_usage: one small row per person per day with how many questions
--      they asked. Only the question count is kept: never the questions or the
--      answers. Rows older than a week are tidied away automatically.
--      Nobody can read or change it from the app; only the ask-moose Edge
--      Function (which holds the admin key) uses it.
--   3. moose_take_question(): counts one question if the person is under the
--      limit (two taps at once can't both sneak past it), and
--      moose_give_back(): un-counts it if Moose couldn't answer.
--
-- Safe to run again.
-- ===========================================================================

begin;

alter table households add column if not exists moose_daily_limit int not null default 30;
alter table households drop constraint if exists households_moose_daily_limit_check;
alter table households add constraint households_moose_daily_limit_check check (moose_daily_limit between 0 and 1000);

create table if not exists moose_usage (
  profile_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  questions int not null default 0,
  primary key (profile_id, day)
);
alter table moose_usage enable row level security;
-- (No policies on purpose: the app can't see or change it.)

create or replace function public.moose_take_question(p_profile uuid, p_day date)
returns table (allowed boolean, used int, daily_limit int)
language plpgsql security definer set search_path = public as $$
declare
  lim int;
  n int;
begin
  select h.moose_daily_limit into lim
    from profiles p join households h on h.id = p.household_id
   where p.id = p_profile;
  if lim is null then
    return query select false, 0, 0;
    return;
  end if;

  delete from moose_usage where profile_id = p_profile and day < p_day - 7;

  if lim > 0 then
    insert into moose_usage as u (profile_id, day, questions) values (p_profile, p_day, 1)
    on conflict (profile_id, day) do update set questions = u.questions + 1
      where u.questions < lim
    returning u.questions into n;
  end if;

  if n is null then
    -- At (or over) the limit: nothing was counted.
    return query select false, coalesce((select questions from moose_usage where profile_id = p_profile and day = p_day), 0), lim;
  else
    return query select true, n, lim;
  end if;
end;
$$;

create or replace function public.moose_give_back(p_profile uuid, p_day date) returns void
language sql security definer set search_path = public as $$
  update moose_usage set questions = greatest(questions - 1, 0) where profile_id = p_profile and day = p_day;
$$;

-- Only the Edge Function (admin key) may call these.
revoke all on function public.moose_take_question(uuid, date) from public, anon, authenticated;
revoke all on function public.moose_give_back(uuid, date) from public, anon, authenticated;
grant execute on function public.moose_take_question(uuid, date) to service_role;
grant execute on function public.moose_give_back(uuid, date) to service_role;

commit;
