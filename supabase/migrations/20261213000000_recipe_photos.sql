-- ===========================================================================
-- "Our result" photos
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it does:
--   1. Adds hero_image_at to recipes: the date the photo was taken (or added,
--      when the photo doesn't say). hero_image_path - where the photo is
--      stored - already exists.
--   2. Creates a private storage "bucket" (a folder in Supabase Storage) called
--      recipe-photos. Each photo lives at  <household>/<recipe>/<time>.jpg.
--      Only JPEGs up to 5 MB are accepted (the app shrinks photos to about
--      300-600 KB before uploading).
--   3. Security rules for that bucket:
--        - everyone in the household can SEE the photos (nobody else can);
--        - only owners/editors can UPLOAD, REPLACE or DELETE them.
--   4. Teaches the history trigger to ignore saves that change only the photo,
--      so adding or replacing a photo doesn't fill History with copies.
-- ===========================================================================

begin;

-- 1. Photo date -------------------------------------------------------------
alter table recipes add column if not exists hero_image_at timestamptz;

-- 2. Private bucket for recipe photos ----------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recipe-photos', 'recipe-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'];

-- 3. Security rules: the first folder of every path is the household's id ------
drop policy if exists "family sees recipe photos" on storage.objects;
drop policy if exists "editors add recipe photos" on storage.objects;
drop policy if exists "editors change recipe photos" on storage.objects;
drop policy if exists "editors delete recipe photos" on storage.objects;

create policy "family sees recipe photos" on storage.objects for select
  using (bucket_id = 'recipe-photos' and (storage.foldername(name))[1] = my_household()::text);
create policy "editors add recipe photos" on storage.objects for insert
  with check (bucket_id = 'recipe-photos' and can_edit() and (storage.foldername(name))[1] = my_household()::text);
create policy "editors change recipe photos" on storage.objects for update
  using (bucket_id = 'recipe-photos' and can_edit() and (storage.foldername(name))[1] = my_household()::text)
  with check (bucket_id = 'recipe-photos' and can_edit() and (storage.foldername(name))[1] = my_household()::text);
create policy "editors delete recipe photos" on storage.objects for delete
  using (bucket_id = 'recipe-photos' and can_edit() and (storage.foldername(name))[1] = my_household()::text);

-- 4. History: skip saves that only touch the Dungeon or photo columns ---------
create or replace function recipes_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (to_jsonb(old) - 'dungeon_at' - 'dungeon_reason' - 'dungeon_by' - 'hero_image_path' - 'hero_image_at' - 'updated_at')
     = (to_jsonb(new) - 'dungeon_at' - 'dungeon_reason' - 'dungeon_by' - 'hero_image_path' - 'hero_image_at' - 'updated_at') then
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

-- Shows the result: the new bucket and its four rules.
select b.id as bucket, b.public, b.file_size_limit,
       (select count(*) from pg_policies p where p.tablename = 'objects' and p.policyname like '%recipe photos%') as rules
from storage.buckets b where b.id = 'recipe-photos';
