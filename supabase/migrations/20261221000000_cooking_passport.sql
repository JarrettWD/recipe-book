-- ===========================================================================
-- Cooking passport
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it adds:
--   1. Four new columns on recipes, for where each dish is from:
--        origin_country      the country's two-letter code, e.g. MA for Morocco
--        origin_label        how to say it, e.g. "Sichuan, China" or "Chinese-American"
--        origin_fact         one kid-friendly fun fact about the dish or the place
--        origin_fact_source  the page the fact was checked against
--      Owner and Editor can change them (the same rule as the rest of a recipe).
--      Filling these in doesn't add an entry to the recipe's history.
--   2. passport_stamps: one stamp per family-list name per country, with the
--      date they tried it and (if it came from one) the recipe.
--        - Everyone in the household can see the passports, Viewers too.
--        - Owner and Editor can add or remove anyone's stamps.
--        - Kids can add stamps only for their own name, and can't remove any.
--        - Viewers can't change anything.
--      Removing a name from the family list removes their stamps; deleting a
--      recipe keeps the stamps it gave.
--
-- Nothing existing is changed or deleted. Safe to run again.
-- ===========================================================================

begin;

-- 1. Where each recipe is from ------------------------------------------------
alter table recipes add column if not exists origin_country text
  check (origin_country is null or origin_country ~ '^[A-Z]{2}$');
alter table recipes add column if not exists origin_label text
  check (origin_label is null or char_length(origin_label) between 1 and 60);
alter table recipes add column if not exists origin_fact text
  check (origin_fact is null or char_length(origin_fact) between 1 and 400);
alter table recipes add column if not exists origin_fact_source text
  check (origin_fact_source is null or char_length(origin_fact_source) <= 500);

-- History: also skip saves that only touch the origin columns.
create or replace function recipes_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  skip text[] := array['dungeon_at', 'dungeon_reason', 'dungeon_by', 'hero_image_path', 'hero_image_at', 'updated_at',
                       'origin_country', 'origin_label', 'origin_fact', 'origin_fact_source'];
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

-- 2. Passport stamps ------------------------------------------------------------
create table if not exists passport_stamps (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  member_id uuid not null references family_members(id) on delete cascade,
  country text not null check (country ~ '^[A-Z]{2}$'),
  recipe_id uuid references recipes(id) on delete set null,
  tried_on date not null default current_date,
  added_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (member_id, country)
);
create index if not exists passport_stamps_household_idx on passport_stamps (household_id);

-- Fills in the household and who added it; the recipe must be from the same book.
create or replace function public.passport_stamps_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select m.household_id into new.household_id from family_members m where m.id = new.member_id;
  new.added_by := auth.uid();
  new.created_at := now();
  if new.tried_on > current_date + 1 then
    raise exception 'A stamp can''t be dated in the future.' using errcode = '22007';
  end if;
  if new.recipe_id is not null
     and not exists (select 1 from recipes r where r.id = new.recipe_id and r.household_id = new.household_id) then
    raise exception 'That recipe isn''t in this book.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists passport_stamps_before_insert on passport_stamps;
create trigger passport_stamps_before_insert before insert on passport_stamps
  for each row execute function passport_stamps_before_insert();

alter table passport_stamps enable row level security;

drop policy if exists "read" on passport_stamps;
drop policy if exists "editors add" on passport_stamps;
drop policy if exists "editors remove" on passport_stamps;
drop policy if exists "kids add own" on passport_stamps;

create policy "read" on passport_stamps for select
  using (household_id = my_household());

create policy "editors add" on passport_stamps for insert
  with check (can_edit() and household_id = my_household());

create policy "editors remove" on passport_stamps for delete
  using (can_edit() and household_id = my_household());

create policy "kids add own" on passport_stamps for insert
  with check (my_role() = 'kid' and household_id = my_household()
              and exists (select 1 from family_members m where m.id = member_id and m.profile_id = auth.uid()));

commit;

-- Shows the result: the 4 new recipe columns and the stamp rules.
select (select count(*) from information_schema.columns
         where table_name = 'recipes' and column_name like 'origin_%') as origin_columns,
       (select count(*) from pg_policies where tablename = 'passport_stamps') as stamp_rules;
