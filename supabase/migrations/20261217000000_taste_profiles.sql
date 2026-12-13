-- ===========================================================================
-- Taste profiles
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it adds:
--   1. taste_profiles: one row per family-list name (JD, Pearl, Maddy, Nomi ...)
--      with their loves, dislikes, "won't eat", allergies and a short note
--      (up to 200 letters). Removing a name from the family list removes its
--      profile too.
--   2. Who can see them: everyone in the household except Viewers.
--   3. Who can change them (enforced by the database):
--        - Owner and Editor: anyone's profile.
--        - Kid: only the profile of the name linked to their own login, and
--          never the allergies (only a grown-up can change those).
--        - Viewer: nothing.
--   4. Each save records who changed it and when.
--
-- Safe to run again.
-- ===========================================================================

begin;

create table if not exists taste_profiles (
  member_id uuid primary key references family_members(id) on delete cascade,
  household_id uuid not null references households(id) on delete cascade,
  loves text[] not null default '{}',
  dislikes text[] not null default '{}',
  wont_eat text[] not null default '{}',
  allergies text[] not null default '{}',
  note text check (note is null or char_length(note) <= 200),
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (coalesce(array_length(loves, 1), 0) <= 50
     and coalesce(array_length(dislikes, 1), 0) <= 50
     and coalesce(array_length(wont_eat, 1), 0) <= 50
     and coalesce(array_length(allergies, 1), 0) <= 50)
);

-- Fills in the household and who changed it, and keeps kids away from allergies.
create or replace function public.taste_profiles_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select m.household_id into new.household_id from family_members m where m.id = new.member_id;
  new.updated_by := auth.uid();
  new.updated_at := now();
  if my_role() = 'kid' then
    if (tg_op = 'INSERT' and coalesce(array_length(new.allergies, 1), 0) > 0)
       or (tg_op = 'UPDATE' and new.allergies is distinct from old.allergies) then
      raise exception 'Only a grown-up (owner or editor) can change allergies.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists taste_profiles_before_write on taste_profiles;
create trigger taste_profiles_before_write before insert or update on taste_profiles
  for each row execute function taste_profiles_before_write();

alter table taste_profiles enable row level security;

drop policy if exists "read" on taste_profiles;
drop policy if exists "editors write" on taste_profiles;
drop policy if exists "kids add own" on taste_profiles;
drop policy if exists "kids change own" on taste_profiles;

create policy "read" on taste_profiles for select
  using (household_id = my_household() and my_role() in ('owner', 'editor', 'kid'));

create policy "editors write" on taste_profiles for all
  using (can_edit() and household_id = my_household())
  with check (can_edit() and household_id = my_household());

create policy "kids add own" on taste_profiles for insert
  with check (my_role() = 'kid'
              and exists (select 1 from family_members m where m.id = member_id and m.profile_id = auth.uid()));

create policy "kids change own" on taste_profiles for update
  using (my_role() = 'kid'
         and exists (select 1 from family_members m where m.id = member_id and m.profile_id = auth.uid()))
  with check (my_role() = 'kid'
              and exists (select 1 from family_members m where m.id = member_id and m.profile_id = auth.uid()));

commit;
