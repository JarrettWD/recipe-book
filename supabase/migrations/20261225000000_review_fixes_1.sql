-- ===========================================================================
-- Fixes from the code review, round 1
-- Paste into the Supabase SQL Editor and press Run. Safe to run more than once.
--
-- 1. Removing someone's login keeps the meal plan.
--    Each planned dish remembers who last changed it. When that person's login was
--    removed, a safety rule got in the way and the removal failed. Now the dish
--    stays and "last changed by" simply becomes empty. The shopping list had a
--    quieter version of the same problem ("added by"), fixed the same way.
--
-- 2. Remaking the shopping list is one all-or-nothing step.
--    The app used to empty the list and then fill it again, so a dropped signal in
--    between left it empty, and two people doing it at once could get everything
--    twice. Now the database does it in one go: it all happens, or nothing does.
--    A second person waits their turn. Items still needed stay where they are, with
--    their tick and "already have"; items people typed in are never touched.
--    For this, each item from the plan gets a hidden name tag (plan_key), and the
--    database refuses two items with the same tag in one week.
--
-- It doesn't change or delete any recipe, planned dish or list item.
-- ===========================================================================

begin;

-- 1. Removing a login -------------------------------------------------------------
-- (While a login is being removed nobody is "signed in" here, so auth.uid() is empty.)
create or replace function public.meal_plan_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.household_id := old.household_id; -- a dish never moves to another family
  else
    new.household_id := my_household();
  end if;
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

-- 2. The shopping list ------------------------------------------------------------
alter table shopping_items add column if not exists plan_key text;
create unique index if not exists shopping_items_one_per_plan_key
  on shopping_items (household_id, week_start, plan_key)
  where source = 'plan' and plan_key is not null;

create or replace function public.shopping_items_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.household_id := my_household();
    new.added_by := auth.uid();
    new.created_at := now();
    if my_role() = 'kid' and (new.source <> 'own' or new.have) then
      raise exception 'Kids can add their own items and tick things off.' using errcode = '42501';
    end if;
  else
    new.household_id := old.household_id;
    -- "Added by" can't be changed, except to empty when that person's login is removed.
    if auth.uid() is not null or new.added_by is not null then
      new.added_by := old.added_by;
    end if;
    new.created_at := old.created_at;
    if my_role() = 'kid'
       and (new.name, new.amount, new.section, new.for_recipes, new.source, new.have, new.week_start, new.plan_key)
           is distinct from
           (old.name, old.amount, old.section, old.for_recipes, old.source, old.have, old.week_start, old.plan_key) then
      raise exception 'Kids can add their own items and tick things off.' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- p_items: [{ "key", "name", "amount", "section", "for_recipes": [...] }, ...]
-- Answers with how many items came from the plan.
create or replace function public.rebuild_shopping_list(p_week date, p_items jsonb) returns integer
language plpgsql security invoker set search_path = public as $$
declare
  hh uuid := my_household();
  item record;
  found_id uuid;
  keep uuid[] := '{}';
begin
  if hh is null or not can_edit() then
    raise exception 'Only an owner or editor can make the shopping list.' using errcode = '42501';
  end if;
  if p_week is null or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'That list doesn''t look right.' using errcode = '22023';
  end if;

  -- One at a time for each family and week: a second person waits here until the first is done.
  perform pg_advisory_xact_lock(hashtextextended('shopping:' || hh || ':' || p_week, 0));

  for item in
    select distinct on (x.key) x.key, x.name, x.amount, x.section, coalesce(x.for_recipes, '{}') as for_recipes
    from jsonb_to_recordset(p_items) as x(key text, name text, amount text, section text, for_recipes text[])
    where x.key <> ''
    order by x.key
  loop
    -- Already on the list? (Items from before this change have no tag yet: those go by name.)
    select s.id into found_id
    from shopping_items s
    where s.household_id = hh and s.week_start = p_week and s.source = 'plan' and s.id <> all (keep)
      and (s.plan_key = item.key or (s.plan_key is null and lower(s.name) = lower(item.name)))
    order by (s.plan_key is not null) desc, (s.checked or s.have) desc, s.created_at
    limit 1;

    if found_id is null then
      insert into shopping_items (household_id, week_start, source, plan_key, name, amount, section, for_recipes)
      values (hh, p_week, 'plan', item.key, item.name, item.amount, item.section, item.for_recipes)
      returning id into found_id;
    else
      -- Never touches "checked" or "have", so ticks stay, even one made this very second.
      update shopping_items s
      set plan_key = item.key, name = item.name, amount = item.amount, section = item.section, for_recipes = item.for_recipes
      where s.id = found_id
        and (s.plan_key, s.name, s.amount, s.section, s.for_recipes)
            is distinct from (item.key, item.name, item.amount, item.section, item.for_recipes);
    end if;
    keep := keep || found_id;
  end loop;

  -- What the plan no longer needs. (Typed-in items are source 'own', so they stay.)
  delete from shopping_items s
  where s.household_id = hh and s.week_start = p_week and s.source = 'plan' and s.id <> all (keep);

  return cardinality(keep);
end;
$$;
revoke all on function public.rebuild_shopping_list(date, jsonb) from public, anon;
grant execute on function public.rebuild_shopping_list(date, jsonb) to authenticated;

commit;

-- Let the app see the new function straight away
notify pgrst, 'reload schema';

-- Check (should show 1, 1 and 1)
select
  (select count(*) from pg_proc where proname = 'rebuild_shopping_list') as list_in_one_step,
  (select count(*) from pg_indexes where indexname = 'shopping_items_one_per_plan_key') as no_doubles,
  (select count(*) from pg_proc where proname = 'meal_plan_before_write' and prosrc like '%old.household_id%') as plan_survives_removal;
