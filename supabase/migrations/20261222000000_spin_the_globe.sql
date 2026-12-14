-- ===========================================================================
-- Spin the globe: country fun facts, country nights and kids' country requests
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it changes:
--   1. country_facts (new): one checked fun fact per country, saved the first
--      time someone lands on it, so the next spin doesn't look it up again.
--      Everyone in the family can read them (viewers too). Only the
--      spin-globe Edge Function writes them (with Wikipedia as
--      the source, or no fact at all, never a made-up one). At most 40 new
--      countries are looked up per day, to keep the cost small.
--   2. meal_plan.country (new column): marks a dinner as a country night
--      ("🌍 Peru night"), so the plan can show "Quiz time!" on it. Empty for
--      every dinner already planned. Who can plan stays the same.
--   3. meal_requests: a kid can now ask for a country night, not only for a
--      recipe ("Maddy asked for a 🌍 Peru night"), with the dish they liked
--      when there is one. One request per kid per country. Who can request
--      stays the same (kids only; viewers can't see requests).
--
-- Nothing existing is removed. Safe to run again.
-- ===========================================================================

begin;

-- 1. Country fun facts ----------------------------------------------------------
create table if not exists country_facts (
  household_id uuid not null references households(id) on delete cascade,
  country text not null check (country ~ '^[A-Z]{2}$'),
  -- null = we searched and found nothing we could back up (tried again after a week)
  fact text check (fact is null or char_length(fact) <= 400),
  source_url text check (source_url is null or char_length(source_url) <= 500),
  checked_at timestamptz not null default now(),
  primary key (household_id, country)
);
alter table country_facts enable row level security;
drop policy if exists "read" on country_facts;
create policy "read" on country_facts for select using (household_id = my_household());
-- (No insert/update/delete policies on purpose: only the spin-globe function writes here.)

-- 2. Country nights on the meal plan ----------------------------------------------
alter table meal_plan add column if not exists country text;
alter table meal_plan drop constraint if exists meal_plan_country_check;
alter table meal_plan add constraint meal_plan_country_check check (country is null or country ~ '^[A-Z]{2}$');

-- 3. Kids can request a country night -----------------------------------------------
alter table meal_requests alter column recipe_id drop not null;
alter table meal_requests add column if not exists country text;
alter table meal_requests add column if not exists dish text;
alter table meal_requests drop constraint if exists meal_requests_country_check;
alter table meal_requests add constraint meal_requests_country_check check (country is null or country ~ '^[A-Z]{2}$');
alter table meal_requests drop constraint if exists meal_requests_dish_check;
alter table meal_requests add constraint meal_requests_dish_check check (dish is null or char_length(dish) between 1 and 80);
alter table meal_requests drop constraint if exists meal_requests_what_check;
alter table meal_requests add constraint meal_requests_what_check check (recipe_id is not null or country is not null);
create unique index if not exists meal_requests_one_country on meal_requests (requested_by, country) where country is not null;

-- Same as before, except the recipe check only applies when there is a recipe.
create or replace function public.meal_requests_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.household_id := my_household();
  new.requested_by := auth.uid();
  select p.display_name into new.requester_name from profiles p where p.id = auth.uid();
  if new.recipe_id is not null
     and not exists (select 1 from recipes r where r.id = new.recipe_id and r.household_id = new.household_id) then
    raise exception 'That recipe isn''t in this book.' using errcode = '42501';
  end if;
  new.created_at := now();
  return new;
end;
$$;

commit;

-- Check (should show: facts_table = 1, plan_country = 1, request_country = 1)
select
  (select count(*) from information_schema.tables where table_name = 'country_facts') as facts_table,
  (select count(*) from information_schema.columns where table_name = 'meal_plan' and column_name = 'country') as plan_country,
  (select count(*) from information_schema.columns where table_name = 'meal_requests' and column_name = 'country') as request_country;
