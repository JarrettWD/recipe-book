-- ===========================================================================
-- Family logins and roles
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- The four roles:
--   owner  - you: everything, plus the People screen.
--   editor - Pearl: add, edit, rate anyone, Dungeon.
--   kid    - Maddy and Nomi: browse, cook, spin the wheel, and rate ONLY as themselves.
--   viewer - your parents: read the whole book, cook mode and photos; no rating or editing.
--
-- What it changes:
--   1. profiles.role may now also be 'viewer'.
--   2. profiles.must_change_password: set when a login is made (or its password reset)
--      with a temporary password; the app then asks for a new one at the next sign-in.
--      password_changed() lets a signed-in person clear it for themselves only.
--   3. Ratings rules (row-level security, enforced by the database, not just the app):
--        - owners and editors can still set anyone's stars, as now;
--        - a kid can only add, change or remove the stars of the family member
--          linked to their own login (family_members.profile_id);
--        - viewers can't rate at all.
--   4. "I cooked this" log: viewers can't add to it (everyone else can, as now).
--   5. Links your login to "JD" in the family list, so your stars are your own too.
--      (Maddy's and Nomi's logins are linked when you add them on the People screen.)
--   6. Removing someone's access keeps everything they made: recipes, history, notes,
--      pairings and the cook log stay, just without "who did it". (Until now the
--      database would refuse to remove a login that had added anything.) Their
--      ratings stay too, on their family-list name.
--
-- Everything else already works by role: only owners/editors can change recipes,
-- chapters, notes, photos, sources and the Dungeon. Viewers and kids fail those
-- checks in the database itself. Creating, changing and removing logins happens
-- in the "people" Edge Function, which checks that the caller is the owner.
--
-- Safe to run again.
-- ===========================================================================

begin;

-- 1. Viewer role ----------------------------------------------------------------
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('owner', 'editor', 'kid', 'viewer'));

-- 2. Temporary passwords --------------------------------------------------------
alter table profiles add column if not exists must_change_password boolean not null default false;

create or replace function public.password_changed() returns void
language sql security definer set search_path = public as $$
  update profiles set must_change_password = false where id = auth.uid();
$$;
revoke all on function public.password_changed() from public, anon;
grant execute on function public.password_changed() to authenticated;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid()
$$;

-- 3. Ratings ----------------------------------------------------------------------
drop policy if exists "write" on ratings;
drop policy if exists "editors rate anyone" on ratings;
drop policy if exists "kids rate as themselves" on ratings;

create policy "editors rate anyone" on ratings for all
  using (can_edit()
         and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())
         and exists (select 1 from family_members m where m.id = member_id and m.household_id = my_household()))
  with check (can_edit()
         and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())
         and exists (select 1 from family_members m where m.id = member_id and m.household_id = my_household()));

create policy "kids rate as themselves" on ratings for all
  using (my_role() = 'kid'
         and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())
         and exists (select 1 from family_members m where m.id = member_id and m.profile_id = auth.uid()))
  with check (my_role() = 'kid'
         and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())
         and exists (select 1 from family_members m where m.id = member_id and m.profile_id = auth.uid()));

-- 4. Cook log: not for viewers -----------------------------------------------------
drop policy if exists "add" on cook_log;
create policy "add" on cook_log for insert
  with check (my_role() in ('owner', 'editor', 'kid')
              and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));

-- 5. Your login is "JD" in the family list -------------------------------------------
update family_members m
   set profile_id = p.id
  from profiles p
 where p.role = 'owner'
   and p.household_id = m.household_id
   and m.display_name = 'JD'
   and m.profile_id is null
   and not exists (select 1 from family_members x where x.profile_id = p.id);

-- 6. Removing a login keeps what they made ------------------------------------------
alter table recipes alter column created_by drop not null;
alter table recipes drop constraint if exists recipes_created_by_fkey;
alter table recipes add constraint recipes_created_by_fkey
  foreign key (created_by) references profiles(id) on delete set null;

alter table recipe_versions alter column changed_by drop not null;
alter table recipe_versions drop constraint if exists recipe_versions_changed_by_fkey;
alter table recipe_versions add constraint recipe_versions_changed_by_fkey
  foreign key (changed_by) references profiles(id) on delete set null;

alter table family_notes alter column author_id drop not null;
alter table family_notes drop constraint if exists family_notes_author_id_fkey;
alter table family_notes add constraint family_notes_author_id_fkey
  foreign key (author_id) references profiles(id) on delete set null;

alter table recipe_pairings alter column added_by drop not null;
alter table recipe_pairings drop constraint if exists recipe_pairings_added_by_fkey;
alter table recipe_pairings add constraint recipe_pairings_added_by_fkey
  foreign key (added_by) references profiles(id) on delete set null;

alter table cook_log alter column cooked_by drop not null;
alter table cook_log drop constraint if exists cook_log_cooked_by_fkey;
alter table cook_log add constraint cook_log_cooked_by_fkey
  foreign key (cooked_by) references profiles(id) on delete set null;

commit;
