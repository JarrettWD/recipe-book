-- A new chapter: "Sauces & Dressings"
-- ============================================================================
-- Paste all of this into the Supabase SQL Editor and press Run. It can be run twice safely.
--
-- What it does:
--   1. Adds one chapter, "Sauces & Dressings", with its own colour (paprika), after Drinks.
--   2. Moves Family Favourites one place along, so it's still the last tab.
-- No recipe is changed or moved, and the other chapters stay exactly as they are.
-- You should see 9 rows: Breakfast ... Drinks, Sauces & Dressings, Family Favourites.

begin;

with added as (
  insert into chapters (household_id, name, colour, sort_order)
  select fav.household_id, 'Sauces & Dressings', '#CF8F5B', fav.sort_order
  from chapters fav
  where fav.auto = 'favourites'
    and not exists (select 1 from chapters c where c.household_id = fav.household_id and c.name = 'Sauces & Dressings')
  returning household_id
)
update chapters set sort_order = sort_order + 1
where auto = 'favourites' and household_id in (select household_id from added);

commit;

select sort_order, name, colour from chapters order by sort_order;
