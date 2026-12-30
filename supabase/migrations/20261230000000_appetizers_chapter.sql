-- A new chapter: "Appetizers"
-- ============================================================================
-- Paste all of this into the Supabase SQL Editor and press Run. It can be run twice safely.
--
-- What it does:
--   1. Adds one chapter, "Appetizers", with its own colour (soft plum), right after Breakfast.
--   2. Moves the chapters after it one place along, so Family Favourites is still the last tab.
-- No recipe is changed or moved, and the other chapters keep their names, colours and order.
-- You should see 10 rows: Breakfast, Appetizers, Mains ... Sauces & Dressings, Family Favourites.

begin;

with added as (
  insert into chapters (household_id, name, colour, sort_order)
  select first.household_id, 'Appetizers', '#A597C2', first.sort_order + 1
  from chapters first
  where first.name = 'Breakfast'
    and not exists (select 1 from chapters c where c.household_id = first.household_id and c.name = 'Appetizers')
  returning household_id, sort_order
)
-- (This only sees the chapters that were there before, so the new one stays where it was put.)
update chapters c set sort_order = c.sort_order + 1
from added
where c.household_id = added.household_id and c.sort_order >= added.sort_order;

commit;

select sort_order, name, colour from chapters order by sort_order;
