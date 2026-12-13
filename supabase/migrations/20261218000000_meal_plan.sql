-- ===========================================================================
-- Weekly meal plan, kids' meal requests and the shopping list
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it adds:
--   1. meal_plan: one dinner per day (a lunch slot can be added later). Each
--      day holds a recipe or a typed meal ("Takeout", "Leftovers") and how
--      many it serves. If a planned recipe is deleted, the day keeps its name.
--   2. meal_requests: a kid's "Request this!" on a recipe, for a grown-up to
--      plan or say no to. One request per kid per recipe.
--   3. shopping_items: the shopping list for each week. Items come from the
--      plan ("Make shopping list") or are typed in ("paper towels"), with a
--      tick for "got it" and "I already have this".
--   4. Who can do what (enforced by the database):
--        - Owner and Editor: plan meals, make the list, everything below.
--        - Kid: see the plan and list, request recipes, add their own list
--          items and tick items off (nothing else on the list).
--        - Viewer: can't see the plan, requests or list.
--   5. Live updates: the plan, requests and list send changes to everyone's
--      phone straight away, so two people can shop together.
--
-- Nothing existing is changed. Safe to run again.
-- ===========================================================================

begin;

-- 1. The meal plan ------------------------------------------------------------
create table if not exists meal_plan (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  day date not null,
  slot text not null default 'dinner' check (slot in ('dinner', 'lunch')),
  recipe_id uuid references recipes(id) on delete set null,
  -- The recipe's name when planned (kept if the recipe is deleted), or the typed meal
  title text not null check (char_length(title) between 1 and 80),
  servings integer check (servings between 1 and 99),
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (household_id, day, slot)
);

create or replace function public.meal_plan_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.household_id := my_household();
  if new.recipe_id is not null
     and not exists (select 1 from recipes r where r.id = new.recipe_id and r.household_id = new.household_id) then
    raise exception 'That recipe isn''t in this book.' using errcode = '42501';
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists meal_plan_before_write on meal_plan;
create trigger meal_plan_before_write before insert or update on meal_plan
  for each row execute function meal_plan_before_write();

alter table meal_plan enable row level security;
drop policy if exists "read" on meal_plan;
drop policy if exists "editors write" on meal_plan;
create policy "read" on meal_plan for select
  using (household_id = my_household() and my_role() in ('owner', 'editor', 'kid'));
create policy "editors write" on meal_plan for all
  using (can_edit() and household_id = my_household())
  with check (can_edit() and household_id = my_household());

-- 2. Kids' requests -------------------------------------------------------------
create table if not exists meal_requests (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  recipe_id uuid not null references recipes(id) on delete cascade,
  requested_by uuid not null references profiles(id) on delete cascade,
  requester_name text not null default '',
  created_at timestamptz not null default now(),
  unique (requested_by, recipe_id)
);

create or replace function public.meal_requests_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.household_id := my_household();
  new.requested_by := auth.uid();
  select p.display_name into new.requester_name from profiles p where p.id = auth.uid();
  if not exists (select 1 from recipes r where r.id = new.recipe_id and r.household_id = new.household_id) then
    raise exception 'That recipe isn''t in this book.' using errcode = '42501';
  end if;
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists meal_requests_before_insert on meal_requests;
create trigger meal_requests_before_insert before insert on meal_requests
  for each row execute function meal_requests_before_insert();

alter table meal_requests enable row level security;
drop policy if exists "read" on meal_requests;
drop policy if exists "kids request" on meal_requests;
drop policy if exists "remove" on meal_requests;
create policy "read" on meal_requests for select
  using (household_id = my_household() and my_role() in ('owner', 'editor', 'kid'));
create policy "kids request" on meal_requests for insert
  with check (my_role() = 'kid');
-- A grown-up plans it or says no; a kid can take their own back.
create policy "remove" on meal_requests for delete
  using (household_id = my_household() and (can_edit() or requested_by = auth.uid()));

-- 3. The shopping list ----------------------------------------------------------
create table if not exists shopping_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  -- The Monday of the week the list is for
  week_start date not null,
  name text not null check (char_length(name) between 1 and 80),
  -- "3", "2 cups + 100 g" (already added up and scaled)
  amount text check (amount is null or char_length(amount) <= 120),
  section text not null default 'other'
    check (section in ('produce', 'meat', 'dairy', 'pantry', 'frozen', 'other')),
  for_recipes text[] not null default '{}',
  -- 'plan' = made from the meal plan, 'own' = typed in by someone
  source text not null default 'own' check (source in ('plan', 'own')),
  checked boolean not null default false,
  have boolean not null default false,
  added_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shopping_items_week on shopping_items (household_id, week_start);

-- Fills in the household and who added it, and keeps kids to "add" and "tick".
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
    new.added_by := old.added_by;
    new.created_at := old.created_at;
    if my_role() = 'kid'
       and (new.name, new.amount, new.section, new.for_recipes, new.source, new.have, new.week_start)
           is distinct from
           (old.name, old.amount, old.section, old.for_recipes, old.source, old.have, old.week_start) then
      raise exception 'Kids can add their own items and tick things off.' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists shopping_items_before_write on shopping_items;
create trigger shopping_items_before_write before insert or update on shopping_items
  for each row execute function shopping_items_before_write();

alter table shopping_items enable row level security;
drop policy if exists "read" on shopping_items;
drop policy if exists "editors write" on shopping_items;
drop policy if exists "kids add" on shopping_items;
drop policy if exists "kids tick" on shopping_items;
drop policy if exists "kids remove own" on shopping_items;
create policy "read" on shopping_items for select
  using (household_id = my_household() and my_role() in ('owner', 'editor', 'kid'));
create policy "editors write" on shopping_items for all
  using (can_edit() and household_id = my_household())
  with check (can_edit() and household_id = my_household());
create policy "kids add" on shopping_items for insert
  with check (my_role() = 'kid');
create policy "kids tick" on shopping_items for update
  using (my_role() = 'kid' and household_id = my_household())
  with check (my_role() = 'kid' and household_id = my_household());
create policy "kids remove own" on shopping_items for delete
  using (my_role() = 'kid' and household_id = my_household() and source = 'own' and added_by = auth.uid());

-- 4. Live updates ---------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['meal_plan', 'meal_requests', 'shopping_items'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

commit;
