-- Family Recipe Book — Phase 1 schema (Supabase / Postgres)
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Includes tables for later phases now (cheap to add early), all protected by row-level security.

create extension if not exists "pgcrypto";

-- ───────────── Household & people ─────────────
create table households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'The Deschamps Kitchen',
  created_at timestamptz not null default now()
);

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  household_id uuid not null references households(id) on delete cascade,
  display_name text not null,
  role text not null default 'kid' check (role in ('owner','editor','kid')),
  avatar_url text,
  created_at timestamptz not null default now()
);

-- Everyone who can be rated for, with or without a login. profile_id links a login later.
create table family_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  is_kid boolean not null default false,
  profile_id uuid unique references profiles(id) on delete set null,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (household_id, display_name)
);

-- Helper functions used by the policies
create or replace function my_household() returns uuid
language sql stable security definer set search_path = public as $$
  select household_id from profiles where id = auth.uid()
$$;

create or replace function can_edit() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('owner','editor') from profiles where id = auth.uid()), false)
$$;

-- ───────────── Book structure ─────────────
create table chapters (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  name text not null,
  colour text not null default '#C9B48D',
  sort_order int not null default 0,
  -- 'favourites' = filled automatically from family ratings; recipes can't be filed in it
  auto text check (auto in ('favourites'))
);
create unique index chapters_one_auto_per_household on chapters (household_id, auto) where auto is not null;

-- Shared with the food inventory app later
create table ingredients_catalog (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  canonical_name text not null,
  aliases text[] not null default '{}',
  category text,
  default_unit text,
  unique (household_id, canonical_name)
);

create table recipes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  chapter_id uuid references chapters(id) on delete set null,
  parent_recipe_id uuid references recipes(id) on delete set null,  -- variations
  variation_name text,                                               -- e.g. 'Slow cooker'
  title text not null,
  description text,
  servings int,
  prep_min int,
  cook_min int,
  total_min int,
  ingredients jsonb not null default '[]',  -- [{qty, unit, item, prep, group, catalog_id, uncertain}]
  steps jsonb not null default '[]',        -- [{n, text, timer_sec}]
  notes text,
  tags text[] not null default '{}',
  hero_image_path text,
  hero_image_at timestamptz,  -- when the "Our result" photo was taken (or added)
  first_made_on date,
  -- The Dungeon: set = hidden from the book (everything else is kept); empty = in the book
  dungeon_at timestamptz,
  dungeon_reason text check (dungeon_reason is null or char_length(dungeon_reason) <= 140),
  dungeon_by uuid references profiles(id) on delete set null,
  schema_version int not null default 1,
  created_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table recipe_sources (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  kind text not null check (kind in ('url','photo','pdf')),
  url text,
  storage_path text,
  page_range text,
  raw_extraction jsonb,
  confidence numeric,
  created_at timestamptz not null default now()
);

create table recipe_versions (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  version_n int not null,
  snapshot jsonb not null,
  changed_by uuid references profiles(id),
  changed_at timestamptz not null default now(),
  reason text,
  unique (recipe_id, version_n)
);

create table family_notes (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  author_id uuid references profiles(id),
  body text not null,
  timer_sec int,               -- optional timing a note can offer to cook mode
  created_at timestamptz not null default now()
);

create table recipe_pairings (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  paired_recipe_id uuid references recipes(id) on delete cascade,
  label text,                  -- for a side not in the book yet
  source text not null default 'family' check (source in ('family','suggested')),
  status text not null default 'kept' check (status in ('kept','dismissed')),
  added_by uuid references profiles(id),
  check (paired_recipe_id is not null or label is not null)
);

-- ───────────── Family activity ─────────────
-- One rating per family member per recipe (see supabase/migrations/20261207000000_family_ratings.sql)
create table ratings (
  recipe_id uuid not null references recipes(id) on delete cascade,
  member_id uuid not null references family_members(id) on delete cascade,
  stars int not null check (stars between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 140),
  rated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (recipe_id, member_id)
);
create index ratings_member_idx on ratings (member_id);

create table cook_log (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  cooked_on date not null default current_date,
  cooked_by uuid references profiles(id)
);

create table active_timers (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  step_n int not null,
  user_id uuid not null references profiles(id) on delete cascade,
  ends_at timestamptz not null,
  early_warning_min int,
  push_subscription jsonb,
  status text not null default 'running' check (status in ('running','fired','cancelled'))
);

-- Keep updated_at fresh and snapshot every edit into recipe_versions
create or replace function recipes_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Saves that only touch the Dungeon or the photo make no history entry
  if (to_jsonb(old) - 'dungeon_at' - 'dungeon_reason' - 'dungeon_by' - 'hero_image_path' - 'hero_image_at' - 'updated_at')
     = (to_jsonb(new) - 'dungeon_at' - 'dungeon_reason' - 'dungeon_by' - 'hero_image_path' - 'hero_image_at' - 'updated_at') then
    return new;
  end if;
  insert into recipe_versions (recipe_id, version_n, snapshot, changed_by)
  values (old.id,
          coalesce((select max(version_n) from recipe_versions where recipe_id = old.id), 0) + 1,
          to_jsonb(old), auth.uid());
  new.updated_at := now();
  return new;
end $$;

create trigger trg_recipes_version before update on recipes
for each row execute function recipes_before_update();

-- Never file a recipe under an automatic chapter (Family Favourites fills itself)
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

-- Stamp who saved a rating and when
create or replace function ratings_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.rated_by := coalesce(auth.uid(), new.rated_by);
  return new;
end $$;

create trigger trg_ratings_stamp before insert or update on ratings
for each row execute function ratings_stamp();

-- ───────────── Row-level security ─────────────
alter table households          enable row level security;
alter table profiles            enable row level security;
alter table family_members      enable row level security;
alter table chapters            enable row level security;
alter table ingredients_catalog enable row level security;
alter table recipes             enable row level security;
alter table recipe_sources      enable row level security;
alter table recipe_versions     enable row level security;
alter table family_notes        enable row level security;
alter table recipe_pairings     enable row level security;
alter table ratings             enable row level security;
alter table cook_log            enable row level security;
alter table active_timers       enable row level security;

create policy "own household" on households for select using (id = my_household());
create policy "household profiles" on profiles for select using (household_id = my_household());
create policy "read" on family_members for select using (household_id = my_household());
create policy "write" on family_members for all using (household_id = my_household() and can_edit()) with check (household_id = my_household() and can_edit());

-- Tables with household_id: everyone in the family reads; owner/editor write
create policy "read" on chapters for select using (household_id = my_household());
create policy "write" on chapters for all using (household_id = my_household() and can_edit()) with check (household_id = my_household() and can_edit());
create policy "read" on ingredients_catalog for select using (household_id = my_household());
create policy "write" on ingredients_catalog for all using (household_id = my_household() and can_edit()) with check (household_id = my_household() and can_edit());
create policy "read" on recipes for select using (household_id = my_household());
create policy "write" on recipes for all using (household_id = my_household() and can_edit()) with check (household_id = my_household() and can_edit());

-- Child tables: access follows the parent recipe
create policy "read" on recipe_sources for select using (exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));
create policy "write" on recipe_sources for all using (can_edit() and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())) with check (can_edit() and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));
create policy "read" on recipe_versions for select using (exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));
create policy "read" on family_notes for select using (exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));
create policy "write" on family_notes for all using (can_edit() and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())) with check (can_edit() and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));
create policy "read" on recipe_pairings for select using (exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));
create policy "write" on recipe_pairings for all using (can_edit() and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())) with check (can_edit() and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));
create policy "read" on cook_log for select using (exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));
create policy "add" on cook_log for insert with check (exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));

-- Ratings: the family reads; owners/editors rate on everyone's behalf (kids have no logins yet).
-- Per-login later: set family_members.profile_id and add a policy matching it to auth.uid().
create policy "read" on ratings for select using (exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household()));
create policy "write" on ratings for all
  using (can_edit() and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())
                    and exists (select 1 from family_members m where m.id = member_id and m.household_id = my_household()))
  with check (can_edit() and exists (select 1 from recipes r where r.id = recipe_id and r.household_id = my_household())
                         and exists (select 1 from family_members m where m.id = member_id and m.household_id = my_household()));

-- Everyone (kids included) runs timers for themselves
create policy "own timers" on active_timers for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ───────────── Storage for original photos & PDFs ─────────────
insert into storage.buckets (id, name, public) values ('recipe-sources', 'recipe-sources', false)
on conflict (id) do nothing;

create policy "family reads sources" on storage.objects for select
  using (bucket_id = 'recipe-sources' and (storage.foldername(name))[1] = my_household()::text);
create policy "editors upload sources" on storage.objects for insert
  with check (bucket_id = 'recipe-sources' and can_edit() and (storage.foldername(name))[1] = my_household()::text);

-- "Our result" photos: <household>/<recipe>/<time>.jpg. Family sees; owners/editors add, replace, delete.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recipe-photos', 'recipe-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

create policy "family sees recipe photos" on storage.objects for select
  using (bucket_id = 'recipe-photos' and (storage.foldername(name))[1] = my_household()::text);
create policy "editors add recipe photos" on storage.objects for insert
  with check (bucket_id = 'recipe-photos' and can_edit() and (storage.foldername(name))[1] = my_household()::text);
create policy "editors change recipe photos" on storage.objects for update
  using (bucket_id = 'recipe-photos' and can_edit() and (storage.foldername(name))[1] = my_household()::text)
  with check (bucket_id = 'recipe-photos' and can_edit() and (storage.foldername(name))[1] = my_household()::text);
create policy "editors delete recipe photos" on storage.objects for delete
  using (bucket_id = 'recipe-photos' and can_edit() and (storage.foldername(name))[1] = my_household()::text);

-- ───────────── Seed: household + default chapters ─────────────
-- After you sign up in the app, run the block in SETUP.md Part 7 to link your login as owner.
with h as (insert into households (name) values ('The Deschamps Kitchen') returning id),
ch as (
  insert into chapters (household_id, name, colour, sort_order, auto)
  select h.id, c.name, c.colour, c.ord, c.auto from h, (values
    ('Breakfast','#D9C9A8',1,null), ('Mains','#C9B48D',2,null), ('Soups & Stews','#A4471F',3,null),
    ('Salads & Sides','#B9C4A0',4,null), ('Baking','#D7B9A0',5,null), ('Desserts','#C7A9B0',6,null),
    ('Drinks','#A9BFC7',7,null), ('Family Favourites','#E0C36E',8,'favourites')
  ) as c(name, colour, ord, auto)
)
insert into family_members (household_id, display_name, is_kid, sort_order)
select h.id, m.name, m.kid, m.ord from h, (values
  ('JD', false, 1), ('Pearl', false, 2), ('Maddy', true, 3), ('Nomi', true, 4)
) as m(name, kid, ord);
