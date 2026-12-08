-- ===========================================================================
-- Family ratings, simple version
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it does:
--   1. Adds family_members: the people in the household who can be rated for,
--      whether or not they have a login (JD, Pearl, Maddy, Nomi).
--   2. Rebuilds ratings so each row belongs to a family member instead of a
--      login: one rating (1-5 stars + optional short comment) per member per
--      recipe. The old ratings table was never used by the app; this script
--      stops without changing anything if it does contain rows.
--   3. Only signed-in owners/editors can add or change ratings. Everyone in the
--      household can read them.
--
-- Switching to per-login ratings later: give a child a login, set
-- family_members.profile_id to their profile id, and add a policy such as
--   create policy "rate as myself" on ratings for all
--     using (exists (select 1 from family_members m where m.id = member_id and m.profile_id = auth.uid()))
--     with check (exists (select 1 from family_members m where m.id = member_id and m.profile_id = auth.uid()));
-- No data has to move.
-- ===========================================================================

begin;

-- 1. Family members --------------------------------------------------------
create table family_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  is_kid boolean not null default false,          -- drives the "Kid-approved" sticker
  profile_id uuid unique references profiles(id) on delete set null,  -- their login, once they have one
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (household_id, display_name)
);

alter table family_members enable row level security;
create policy "read" on family_members for select using (household_id = my_household());
create policy "write" on family_members for all
  using (household_id = my_household() and can_edit())
  with check (household_id = my_household() and can_edit());

-- 2. Ratings, one per family member per recipe ------------------------------
do $$
begin
  if exists (select 1 from ratings) then
    raise exception 'The ratings table already has rows. Nothing was changed - ask for help before running this.';
  end if;
end $$;

drop table ratings;

create table ratings (
  recipe_id uuid not null references recipes(id) on delete cascade,
  member_id uuid not null references family_members(id) on delete cascade,
  stars int not null check (stars between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 140),
  rated_by uuid references profiles(id) on delete set null,   -- which login saved it
  updated_at timestamptz not null default now(),
  primary key (recipe_id, member_id)
);

create index ratings_member_idx on ratings (member_id);

-- Stamp who saved a rating and when, whatever the app sends.
create or replace function ratings_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.rated_by := coalesce(auth.uid(), new.rated_by);
  return new;
end $$;

create trigger trg_ratings_stamp before insert or update on ratings
for each row execute function ratings_stamp();

alter table ratings enable row level security;

-- Everyone in the household reads the ratings of the household's recipes.
create policy "read" on ratings for select
  using (exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));

-- Owners/editors write, and only for a recipe AND a family member of their own household.
create policy "write" on ratings for all
  using (
    can_edit()
    and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())
    and exists (select 1 from family_members m where m.id = member_id and m.household_id = my_household())
  )
  with check (
    can_edit()
    and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())
    and exists (select 1 from family_members m where m.id = member_id and m.household_id = my_household())
  );

grant select, insert, update, delete on family_members, ratings to authenticated;

-- 3. The family -------------------------------------------------------------
-- Added to the household that has an owner (yours). Edit names later in
-- Table Editor -> family_members.
insert into family_members (household_id, display_name, is_kid, sort_order)
select p.household_id, m.name, m.kid, m.ord
from (select distinct household_id from profiles where role = 'owner') p,
     (values ('JD', false, 1), ('Pearl', false, 2), ('Maddy', true, 3), ('Nomi', true, 4)) as m(name, kid, ord)
on conflict (household_id, display_name) do nothing;

commit;

-- Shows the result: you should see JD, Pearl, Maddy, Nomi.
select display_name, is_kid, sort_order from family_members order by sort_order;
