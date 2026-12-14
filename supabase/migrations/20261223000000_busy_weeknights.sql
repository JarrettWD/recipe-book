-- ===========================================================================
-- Busy weeknight helpers (soccer season)
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it changes:
--   1. recipes.weeknight_tags (new): each recipe can be ⚡ Quick, 🍲 Slow cooker
--      and/or ❄️ Make-ahead (stored as quick, slow_cooker, make_ahead; nothing
--      else is allowed). Empty for every recipe until Claude fills them in.
--      Changing these tags doesn't make a new entry in a recipe's history
--      (just like its country and fun fact).
--   2. plan_settings (new): one row for the family's planner: which weekdays
--      are busy (e.g. Tue and Thu), the soccer-season on/off switch, dinner
--      time (5:30 pm to start), the family's time zone, and who gets the
--      slow-cooker reminder. Owner and Editor change it; kids can see it.
--   3. busy_days (new): single days marked busy, or a repeating busy day
--      switched off just this once. Same rules as plan_settings.
--   4. push_devices (new): the phones each person turned reminders on for.
--      You only ever see your own phones; the planner can only see *whether*
--      someone has one ("phone set up"), not the phone itself.
--   5. cooker_reminders (new): which slow-cooker reminders went out, so each
--      planned dinner gets one reminder only. Only the reminder job uses it.
--   6. Live updates for plan_settings and busy_days (like the meal plan has).
--
-- Nothing existing is removed. Safe to run again.
-- ===========================================================================

begin;

-- 1. Weeknight tags on recipes --------------------------------------------------
alter table recipes add column if not exists weeknight_tags text[] not null default '{}';
alter table recipes drop constraint if exists recipes_weeknight_tags_check;
alter table recipes add constraint recipes_weeknight_tags_check
  check (weeknight_tags <@ array['quick', 'slow_cooker', 'make_ahead']::text[]);

-- Same as before, with weeknight_tags added to the fields that don't make a history entry.
create or replace function public.recipes_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  skip text[] := array['dungeon_at', 'dungeon_reason', 'dungeon_by', 'hero_image_path', 'hero_image_at', 'updated_at',
                       'origin_country', 'origin_label', 'origin_fact', 'origin_fact_source', 'weeknight_tags'];
begin
  if (to_jsonb(old) - skip) = (to_jsonb(new) - skip) then
    return new;  -- nothing in the recipe itself changed: no history entry
  end if;
  insert into recipe_versions (recipe_id, version_n, snapshot, changed_by)
  values (old.id,
          coalesce((select max(version_n) from recipe_versions where recipe_id = old.id), 0) + 1,
          to_jsonb(old), auth.uid());
  new.updated_at := now();
  return new;
end $$;

-- 2. The planner's settings -------------------------------------------------------
create table if not exists plan_settings (
  household_id uuid primary key references households(id) on delete cascade,
  -- 1 = Monday ... 7 = Sunday
  busy_weekdays smallint[] not null default '{}' check (busy_weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  busy_on boolean not null default true,
  dinner_time time not null default '17:30',
  time_zone text not null default 'UTC' check (char_length(time_zone) between 1 and 64),
  remind_profiles uuid[] not null default '{}' check (cardinality(remind_profiles) <= 20),
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table plan_settings enable row level security;
drop policy if exists "read" on plan_settings;
create policy "read" on plan_settings for select
  using (household_id = my_household() and my_role() in ('owner', 'editor', 'kid'));
drop policy if exists "editors write" on plan_settings;
create policy "editors write" on plan_settings for all
  using (can_edit() and household_id = my_household())
  with check (can_edit() and household_id = my_household());

-- 3. Single busy (or not-busy-this-time) days --------------------------------------
create table if not exists busy_days (
  household_id uuid not null references households(id) on delete cascade,
  day date not null,
  busy boolean not null,  -- true: busy that day; false: a repeating busy day that isn't, this time
  primary key (household_id, day)
);
alter table busy_days enable row level security;
drop policy if exists "read" on busy_days;
create policy "read" on busy_days for select
  using (household_id = my_household() and my_role() in ('owner', 'editor', 'kid'));
drop policy if exists "editors write" on busy_days;
create policy "editors write" on busy_days for all
  using (can_edit() and household_id = my_household())
  with check (can_edit() and household_id = my_household());

-- 4. Phones that get reminders ---------------------------------------------------
create table if not exists push_devices (
  endpoint text primary key check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  profile_id uuid not null references profiles(id) on delete cascade,
  subscription jsonb not null,
  updated_at timestamptz not null default now()
);
alter table push_devices enable row level security;
drop policy if exists "own phones" on push_devices;
create policy "own phones" on push_devices for select using (profile_id = auth.uid());
drop policy if exists "forget own phone" on push_devices;
create policy "forget own phone" on push_devices for delete using (profile_id = auth.uid());

-- Saves this phone for the person signed in (a phone shared by two logins follows the last one).
create or replace function public.save_push_device(sub jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in first.' using errcode = '42501'; end if;
  if coalesce(sub->>'endpoint', '') not like 'https://%' or sub->'keys'->>'p256dh' is null or sub->'keys'->>'auth' is null then
    raise exception 'That isn''t a phone notification address.' using errcode = '22023';
  end if;
  insert into push_devices (endpoint, profile_id, subscription, updated_at)
  values (sub->>'endpoint', auth.uid(),
          jsonb_build_object('endpoint', sub->>'endpoint', 'keys', jsonb_build_object('p256dh', sub->'keys'->>'p256dh', 'auth', sub->'keys'->>'auth')),
          now())
  on conflict (endpoint) do update set profile_id = excluded.profile_id, subscription = excluded.subscription, updated_at = now();
end $$;
revoke all on function public.save_push_device(jsonb) from public, anon;
grant execute on function public.save_push_device(jsonb) to authenticated;

-- Who in the family has at least one phone set up (just the ids, for the planner).
create or replace function public.people_with_phones() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct d.profile_id from push_devices d join profiles p on p.id = d.profile_id
  where p.household_id = my_household() and my_role() in ('owner', 'editor', 'kid');
$$;
revoke all on function public.people_with_phones() from public, anon;
grant execute on function public.people_with_phones() to authenticated;

-- 5. Reminders already sent ------------------------------------------------------
create table if not exists cooker_reminders (
  meal_plan_id uuid primary key references meal_plan(id) on delete cascade,
  sent_at timestamptz not null default now()
);
alter table cooker_reminders enable row level security;
-- (No policies on purpose: only the reminder job, with the service key, uses it.)

-- 6. Live updates: a busy day marked on one phone shows on the others straight away --------
do $$
declare t text;
begin
  foreach t in array array['plan_settings', 'busy_days'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

commit;

-- Check (should show 1 for each)
select
  (select count(*) from information_schema.columns where table_name = 'recipes' and column_name = 'weeknight_tags') as recipe_tags,
  (select count(*) from information_schema.tables where table_name = 'plan_settings') as settings,
  (select count(*) from information_schema.tables where table_name = 'busy_days') as busy,
  (select count(*) from information_schema.tables where table_name = 'push_devices') as phones,
  (select count(*) from information_schema.tables where table_name = 'cooker_reminders') as reminders;
