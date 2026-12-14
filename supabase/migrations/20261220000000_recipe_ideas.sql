-- ===========================================================================
-- Try something new: recipe ideas from the web
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it adds:
--   1. households.ideas_daily_limit: how many "Find new recipes" searches the
--      whole household may do per day (starts at 5).
--      To change it later, run for example:
--        update households set ideas_daily_limit = 8;
--   2. ideas_usage: one small row per household per day with how many searches
--      were done. Only the count is kept. Nobody can read or change it from the
--      app; only the recipe-ideas Edge Function (which holds the admin key) uses
--      it. ideas_left() lets the app show "3 of 5 searches left today".
--   3. recipe_ideas: the last few sets of 3 ideas, so they're still there when
--      you come back (no need to search again). Owner, Editor and Kids can see
--      them; Viewers can't. Only the Edge Function adds them.
--   4. idea_dismissals: "Not for us" - those recipes are never suggested again.
--      Owner, Editor and Kids can add one; Owner and Editor can take one back.
--
-- Safe to run again.
-- ===========================================================================

begin;

-- 1. The daily limit -----------------------------------------------------------------
alter table households add column if not exists ideas_daily_limit int not null default 5;
alter table households drop constraint if exists households_ideas_daily_limit_check;
alter table households add constraint households_ideas_daily_limit_check check (ideas_daily_limit between 0 and 100);

-- 2. Searches per day ------------------------------------------------------------------
create table if not exists ideas_usage (
  household_id uuid not null references households(id) on delete cascade,
  day date not null,
  searches int not null default 0,
  primary key (household_id, day)
);
alter table ideas_usage enable row level security;
-- (No policies on purpose: the app can't see or change it.)

create or replace function public.ideas_take_search(p_household uuid, p_day date)
returns table (allowed boolean, used int, daily_limit int)
language plpgsql security definer set search_path = public as $$
declare
  lim int;
  n int;
begin
  select h.ideas_daily_limit into lim from households h where h.id = p_household;
  if lim is null then
    return query select false, 0, 0;
    return;
  end if;
  delete from ideas_usage where household_id = p_household and day < p_day - 7;
  if lim > 0 then
    insert into ideas_usage as u (household_id, day, searches) values (p_household, p_day, 1)
    on conflict (household_id, day) do update set searches = u.searches + 1
      where u.searches < lim
    returning u.searches into n;
  end if;
  if n is null then
    return query select false, coalesce((select searches from ideas_usage where household_id = p_household and day = p_day), 0), lim;
  else
    return query select true, n, lim;
  end if;
end;
$$;

create or replace function public.ideas_give_back(p_household uuid, p_day date) returns void
language sql security definer set search_path = public as $$
  update ideas_usage set searches = greatest(searches - 1, 0) where household_id = p_household and day = p_day;
$$;

revoke all on function public.ideas_take_search(uuid, date) from public, anon, authenticated;
revoke all on function public.ideas_give_back(uuid, date) from public, anon, authenticated;
grant execute on function public.ideas_take_search(uuid, date) to service_role;
grant execute on function public.ideas_give_back(uuid, date) to service_role;

-- For the app: how many searches are used and allowed today (not for viewers).
create or replace function public.ideas_left(p_day date)
returns table (used int, daily_limit int)
language sql stable security definer set search_path = public as $$
  select coalesce((select u.searches from ideas_usage u where u.household_id = h.id and u.day = p_day), 0),
         h.ideas_daily_limit
    from households h
   where h.id = my_household() and my_role() in ('owner', 'editor', 'kid');
$$;
revoke all on function public.ideas_left(date) from public, anon;
grant execute on function public.ideas_left(date) to authenticated;

-- 3. Saved sets of ideas ---------------------------------------------------------------
create table if not exists recipe_ideas (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  based_on text not null check (based_on in ('ratings', 'tastes')),
  items jsonb not null default '[]'
);
create index if not exists recipe_ideas_latest on recipe_ideas (household_id, created_at desc);
alter table recipe_ideas enable row level security;
drop policy if exists "read" on recipe_ideas;
create policy "read" on recipe_ideas for select
  using (household_id = my_household() and my_role() in ('owner', 'editor', 'kid'));

-- 4. "Not for us" ----------------------------------------------------------------------
create table if not exists idea_dismissals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default my_household() references households(id) on delete cascade,
  url text not null check (char_length(url) between 8 and 1000),
  title text not null check (char_length(title) between 1 and 200),
  dismissed_by uuid default auth.uid() references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (household_id, url)
);
alter table idea_dismissals enable row level security;
drop policy if exists "read" on idea_dismissals;
drop policy if exists "add" on idea_dismissals;
drop policy if exists "take back" on idea_dismissals;
create policy "read" on idea_dismissals for select
  using (household_id = my_household() and my_role() in ('owner', 'editor', 'kid'));
create policy "add" on idea_dismissals for insert
  with check (household_id = my_household() and my_role() in ('owner', 'editor', 'kid') and dismissed_by = auth.uid());
create policy "take back" on idea_dismissals for delete
  using (household_id = my_household() and can_edit());

commit;
