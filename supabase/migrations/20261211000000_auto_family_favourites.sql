-- ===========================================================================
-- Family Favourites fills itself
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it does:
--   1. Marks the "Family Favourites" chapter as automatic (chapters.auto =
--      'favourites'). The app then shows every recipe the family rates 4 stars
--      or more on average there, while each recipe also stays in its own chapter.
--   2. Takes any recipe that was filed directly under Family Favourites out of
--      it (it becomes "no chapter" until you pick a real one with Edit).
--   3. Stops anyone filing a recipe under an automatic chapter in future, even
--      from an old copy of the app.
--
-- Nothing else changes. Editing history already works: every save of a recipe
-- copies the previous version into recipe_versions (the trigger from Night 1).
-- ===========================================================================

begin;

-- 1. Automatic chapters ----------------------------------------------------
alter table chapters add column auto text check (auto in ('favourites'));

-- At most one automatic Family Favourites per household.
create unique index chapters_one_auto_per_household on chapters (household_id, auto) where auto is not null;

update chapters set auto = 'favourites' where name = 'Family Favourites';

-- 2. Recipes filed directly under it lose that chapter ----------------------
update recipes set chapter_id = null
where chapter_id in (select id from chapters where auto is not null);

-- 3. Never file a recipe under an automatic chapter ------------------------
create or replace function recipes_check_chapter() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.chapter_id is not null
     and exists (select 1 from chapters c where c.id = new.chapter_id and c.auto is not null) then
    raise exception 'Family Favourites fills itself from the family ratings, so a recipe cannot be filed in it. Pick another chapter.';
  end if;
  return new;
end $$;

create trigger trg_recipes_check_chapter before insert or update of chapter_id on recipes
for each row execute function recipes_check_chapter();

commit;

-- Shows the result: Family Favourites should say "favourites" in the auto column.
select name, auto, sort_order from chapters order by sort_order;
