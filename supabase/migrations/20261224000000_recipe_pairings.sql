-- ===========================================================================
-- "Goes well with" (side dish pairings)
-- Paste into the Supabase SQL Editor and press Run. Safe to run more than once.
--
-- No new table: the book has had an empty `recipe_pairings` table from the start,
-- and it already fits. One row = "these two recipes go together" (shown on both
-- recipes' pages), or "this recipe goes with a typed dish" that isn't in the book.
-- Who can do what is already set too: the family sees, Owner and Editor change.
--
-- This only adds safety rules, so the database refuses mistakes by itself:
--   1. A recipe can't be paired with itself, or with another family's recipe,
--      and the database fills in who added it.
--   2. The same pair can't be saved twice (in either direction).
-- It doesn't change any recipe.
-- ===========================================================================

begin;

-- 1. Checks on every new or changed pairing ---------------------------------------
create or replace function public.recipe_pairings_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from recipes r where r.id = new.recipe_id and r.household_id = my_household()) then
    raise exception 'That recipe isn''t in this book.' using errcode = '42501';
  end if;
  if new.paired_recipe_id is not null then
    if new.paired_recipe_id = new.recipe_id then
      raise exception 'A recipe can''t go with itself.' using errcode = '23514';
    end if;
    if not exists (select 1 from recipes r where r.id = new.paired_recipe_id and r.household_id = my_household()) then
      raise exception 'That recipe isn''t in this book.' using errcode = '42501';
    end if;
    new.label := null; -- a linked recipe uses its own name
  else
    new.label := btrim(new.label);
    if new.label is null or char_length(new.label) not between 1 and 80 then
      raise exception 'Give the dish a name (up to 80 letters).' using errcode = '23514';
    end if;
  end if;
  new.added_by := case when tg_op = 'INSERT' then auth.uid() else old.added_by end;
  return new;
end;
$$;

-- (Only the parts a person can change: removing a login still clears added_by by itself.)
drop trigger if exists recipe_pairings_before_write on recipe_pairings;
create trigger recipe_pairings_before_write
  before insert or update of recipe_id, paired_recipe_id, label on recipe_pairings
  for each row execute function recipe_pairings_before_write();

-- 2. No doubles: Stew + Bread is the same pair as Bread + Stew -----------------------
delete from recipe_pairings a using recipe_pairings b
where a.id > b.id
  and ((a.paired_recipe_id is not null
        and least(a.recipe_id, a.paired_recipe_id) = least(b.recipe_id, b.paired_recipe_id)
        and greatest(a.recipe_id, a.paired_recipe_id) = greatest(b.recipe_id, b.paired_recipe_id)
        and b.paired_recipe_id is not null)
    or (a.paired_recipe_id is null and b.paired_recipe_id is null
        and a.recipe_id = b.recipe_id and lower(a.label) = lower(b.label)));

create unique index if not exists recipe_pairings_one_per_pair
  on recipe_pairings (least(recipe_id, paired_recipe_id), greatest(recipe_id, paired_recipe_id))
  where paired_recipe_id is not null;
create unique index if not exists recipe_pairings_one_per_label
  on recipe_pairings (recipe_id, lower(label))
  where paired_recipe_id is null;

commit;

-- Check (should show 1 and 2)
select
  (select count(*) from pg_trigger where tgname = 'recipe_pairings_before_write') as safety_check,
  (select count(*) from pg_indexes where indexname like 'recipe_pairings_one_per_%') as no_doubles;
