-- ===========================================================================
-- The Dungeon
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it does:
--   1. Adds three columns to recipes: when it was sent to the Dungeon, the
--      optional reason ("Nomi: too spicy") and who sent it. Empty = in the book.
--      Banishing changes nothing else: ingredients, notes, ratings, photos and
--      history all stay, and Resurrect simply empties the three columns again.
--   2. Teaches the history trigger to ignore saves that change nothing but the
--      Dungeon columns, so banishing and resurrecting don't fill the history
--      with copies that are identical to the recipe.
--
-- Who may banish or resurrect: owners/editors only - the existing rule that
-- only they can change recipes already covers it.
-- ===========================================================================

begin;

-- 1. Dungeon columns ---------------------------------------------------------
alter table recipes
  add column dungeon_at timestamptz,
  add column dungeon_reason text check (dungeon_reason is null or char_length(dungeon_reason) <= 140),
  add column dungeon_by uuid references profiles(id) on delete set null;

-- 2. History: skip saves that only touch the Dungeon columns ------------------
create or replace function recipes_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (to_jsonb(old) - 'dungeon_at' - 'dungeon_reason' - 'dungeon_by' - 'updated_at')
     = (to_jsonb(new) - 'dungeon_at' - 'dungeon_reason' - 'dungeon_by' - 'updated_at') then
    return new;  -- nothing in the recipe itself changed: no history entry
  end if;
  insert into recipe_versions (recipe_id, version_n, snapshot, changed_by)
  values (old.id,
          coalesce((select max(version_n) from recipe_versions where recipe_id = old.id), 0) + 1,
          to_jsonb(old), auth.uid());
  new.updated_at := now();
  return new;
end $$;

commit;

-- Shows the result: three new columns, all empty for now.
select title, dungeon_at, dungeon_reason from recipes order by title;
