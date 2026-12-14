-- ===========================================================================
-- Meal plan: several dishes per day, and a private calendar link
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it changes:
--   1. meal_plan: a day can now hold several dishes (main, sides, dessert),
--      each with its own servings, in an order you choose. Until now each
--      day allowed only one; that rule is removed and an order number is
--      added. Everything already planned stays, as each day's first dish.
--      Up to 12 dishes per day.
--   2. calendar_feeds: one secret calendar link per household, for Google
--      Calendar. Only the owner can see it or reset it (resetting makes the
--      old link stop working). The link itself is checked by the
--      meal-calendar Edge Function, which only ever reads the meal plan.
--
-- Safe to run again.
-- ===========================================================================

begin;

-- 1. Several dishes per day -------------------------------------------------------
alter table meal_plan add column if not exists position integer not null default 0;
alter table meal_plan drop constraint if exists meal_plan_household_id_day_slot_key;
create index if not exists meal_plan_by_day on meal_plan (household_id, day, slot, position);

-- Same as before, plus: no more than 12 dishes on one day.
create or replace function public.meal_plan_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.household_id := my_household();
  if new.recipe_id is not null
     and not exists (select 1 from recipes r where r.id = new.recipe_id and r.household_id = new.household_id) then
    raise exception 'That recipe isn''t in this book.' using errcode = '42501';
  end if;
  if tg_op = 'INSERT'
     and (select count(*) from meal_plan m
          where m.household_id = new.household_id and m.day = new.day and m.slot = new.slot) >= 12 then
    raise exception 'That day already has 12 dishes.' using errcode = '23514';
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;

-- 2. The calendar link ----------------------------------------------------------------
create table if not exists calendar_feeds (
  household_id uuid primary key references households(id) on delete cascade,
  token text not null unique check (char_length(token) >= 48),
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
-- No policies: nobody reads this table directly. The owner uses calendar_link() below,
-- and the Edge Function uses its own server key.
alter table calendar_feeds enable row level security;

-- The owner's calendar link secret: made the first time it's asked for; reset = a new one.
create or replace function public.calendar_link(reset boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if my_role() is distinct from 'owner' then
    raise exception 'Only the owner can see the calendar link.' using errcode = '42501';
  end if;
  select c.token into t from calendar_feeds c where c.household_id = my_household();
  if t is null or reset then
    -- 64 random letters and digits (two random UUIDs without their dashes)
    t := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into calendar_feeds (household_id, token, created_by) values (my_household(), t, auth.uid())
    on conflict (household_id) do update set token = excluded.token, created_by = excluded.created_by, created_at = now();
  end if;
  return t;
end;
$$;
revoke all on function public.calendar_link(boolean) from public, anon;
grant execute on function public.calendar_link(boolean) to authenticated;

commit;
