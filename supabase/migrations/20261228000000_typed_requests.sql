-- ===========================================================================
-- Kids' typed requests, the "Not in the book yet" wish list, and request pings
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it changes:
--   1. Requests (meal_requests): someone can now ask for a dish that isn't in
--      the book, just by typing it ("Tacos!"), with a short note if they like.
--      Kids can do this, and so can the Owner and Editors. Viewers still can't.
--   2. recipe_wishes (new): the "Not in the book yet" list. Every typed request
--      is copied here with who asked and when. Only the Owner and Editors see
--      it. An item goes away when a matching recipe is added to the book, when
--      you dismiss it, or when the kid takes the request back.
--      "Matching" = every word of the wish is in the new recipe's title, so
--      "Tacos" is matched by "Beef Tacos". The waiting request then turns into
--      a request for that recipe.
--   3. request_pings (new): a short to-do list for the notifications, so each
--      request is sent to the grown-ups' phones once. The app can't read it;
--      only the notification job uses it. A kid asking for the same thing again
--      within an hour doesn't ping again, and one kid can send 10 pings an hour.
--
-- No recipes, plans or existing requests are changed or deleted. Safe to run again.
-- ===========================================================================

begin;

-- 1. Typed requests ------------------------------------------------------------------
alter table meal_requests add column if not exists note text;
alter table meal_requests drop constraint if exists meal_requests_note_check;
alter table meal_requests add constraint meal_requests_note_check check (note is null or char_length(note) between 1 and 200);
-- A request is for a recipe, a country night, or (new) a typed dish.
alter table meal_requests drop constraint if exists meal_requests_what_check;
alter table meal_requests add constraint meal_requests_what_check check (recipe_id is not null or country is not null or dish is not null);
create unique index if not exists meal_requests_one_dish on meal_requests (requested_by, lower(dish))
  where recipe_id is null and country is null;

create or replace function public.meal_requests_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.household_id := my_household();
  new.requested_by := auth.uid();
  select p.display_name into new.requester_name from profiles p where p.id = auth.uid();
  if new.recipe_id is not null
     and not exists (select 1 from recipes r where r.id = new.recipe_id and r.household_id = new.household_id) then
    raise exception 'That recipe isn''t in this book.' using errcode = '42501';
  end if;
  new.dish := nullif(btrim(regexp_replace(new.dish, '\s+', ' ', 'g')), '');
  new.note := nullif(btrim(new.note), '');
  if (select count(*) from meal_requests m where m.requested_by = auth.uid()) >= 30 then
    raise exception 'That''s a lot of requests! Take one back first.' using errcode = '22023';
  end if;
  new.created_at := now();
  return new;
end;
$$;

drop policy if exists "kids request" on meal_requests;
drop policy if exists "family request" on meal_requests;
create policy "family request" on meal_requests for insert
  with check (my_role() in ('owner', 'editor', 'kid'));

-- 2. The wish list ---------------------------------------------------------------------
create table if not exists recipe_wishes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  dish text not null check (char_length(dish) between 1 and 80),
  note text check (note is null or char_length(note) <= 200),
  requested_by uuid references profiles(id) on delete set null,
  requester_name text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists recipe_wishes_once on recipe_wishes (household_id, requested_by, lower(dish));
alter table recipe_wishes enable row level security;
drop policy if exists "editors read" on recipe_wishes;
create policy "editors read" on recipe_wishes for select using (household_id = my_household() and can_edit());
drop policy if exists "editors dismiss" on recipe_wishes;
create policy "editors dismiss" on recipe_wishes for delete using (household_id = my_household() and can_edit());
-- (No insert or update rules on purpose: wishes are only made from typed requests, below.)

-- The words of a dish or title, ready to compare: "Grandma's Tacos!" -> {grandma, taco}
create or replace function public.dish_words(t text) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(distinct w), '{}') from (
    select case when x ~ 'ies$' then regexp_replace(x, 'ies$', 'y')
                when x ~ 'oes$' then regexp_replace(x, 'oes$', 'o')
                when x ~ '[^s]s$' then regexp_replace(x, 's$', '')
                else x end as w
    from regexp_split_to_table(regexp_replace(lower(coalesce(t, '')), '[''’]', '', 'g'), '[^[:alnum:]]+') as x
    where x <> '' and x not in ('a', 'an', 'the', 'and', 'with', 'of', 'some')
  ) s;
$$;

-- The wishes and waiting requests for these dishes are granted by this recipe. (Only used below.)
create or replace function public.grant_dishes(p_household uuid, p_recipe uuid, p_title text, p_dish text) returns void
language plpgsql security definer set search_path = public as $$
declare
  m record;
begin
  delete from recipe_wishes w
   where w.household_id = p_household
     and (lower(w.dish) = lower(p_dish)
          or (cardinality(dish_words(w.dish)) > 0 and dish_words(w.dish) <@ dish_words(p_title)));
  for m in select r.id, r.requested_by from meal_requests r
            where r.household_id = p_household and r.recipe_id is null and r.country is null
              and (lower(r.dish) = lower(p_dish)
                   or (cardinality(dish_words(r.dish)) > 0 and dish_words(r.dish) <@ dish_words(p_title)))
  loop
    if exists (select 1 from meal_requests x where x.requested_by = m.requested_by and x.recipe_id = p_recipe) then
      delete from meal_requests where id = m.id;
    else
      update meal_requests set recipe_id = p_recipe where id = m.id;
    end if;
  end loop;
end $$;
revoke all on function public.grant_dishes(uuid, uuid, text, text) from public, anon, authenticated;

-- A new recipe in the book clears the wishes it matches. (A problem here never stops a recipe being saved.)
create or replace function public.recipes_grant_wishes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform grant_dishes(new.household_id, new.id, new.title, null);
  return null;
exception when others then
  raise warning 'Wish list not updated: %', sqlerrm;
  return null;
end $$;
drop trigger if exists recipes_grant_wishes on recipes;
create trigger recipes_grant_wishes after insert on recipes for each row execute function recipes_grant_wishes();

-- "Import it" on a wish: the imported recipe grants it, whatever its title turned out to be.
create or replace function public.grant_wish(p_dish text, p_recipe uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(can_edit(), false) or not exists (select 1 from recipes r where r.id = p_recipe and r.household_id = my_household()) then
    raise exception 'Only the owner or editors can do that.' using errcode = '42501';
  end if;
  perform grant_dishes(my_household(), p_recipe, '', p_dish);
end $$;
revoke all on function public.grant_wish(text, uuid) from public, anon;
grant execute on function public.grant_wish(text, uuid) to authenticated;

-- 3. Pings to the grown-ups' phones --------------------------------------------------------
create table if not exists request_pings (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  requested_by uuid not null references profiles(id) on delete cascade,
  requester_name text not null,
  what text,                      -- the dish or recipe
  country text,                   -- a country night
  note text,
  created_at timestamptz not null default now(),
  attempts smallint not null default 0,
  claimed_at timestamptz,
  sent_at timestamptz
);
alter table request_pings enable row level security;
-- (No policies on purpose: only the notification job, with the service key, uses it.)

create or replace function public.meal_requests_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  label text := coalesce((select r.title from recipes r where r.id = new.recipe_id), new.dish);
begin
  if new.recipe_id is null and new.country is null then
    insert into recipe_wishes (household_id, dish, note, requested_by, requester_name)
    values (new.household_id, new.dish, new.note, new.requested_by, new.requester_name)
    on conflict (household_id, requested_by, lower(dish)) do update set note = coalesce(excluded.note, recipe_wishes.note);
  end if;

  if my_role() = 'kid' then
    delete from request_pings p where p.household_id = new.household_id and p.created_at < now() - interval '2 days';
    if (select count(*) from request_pings p where p.requested_by = new.requested_by and p.created_at > now() - interval '1 hour') < 10
       and not exists (select 1 from request_pings p where p.requested_by = new.requested_by and p.created_at > now() - interval '1 hour'
                        and p.what is not distinct from label and p.country is not distinct from new.country) then
      insert into request_pings (household_id, requested_by, requester_name, what, country, note)
      values (new.household_id, new.requested_by, coalesce(new.requester_name, ''), label, new.country, new.note);
      -- Send it now. (If this call fails, the every-minute job sends it.)
      begin
        perform net.http_post(
          url := 'https://igamqvhcpcfuszqbrnne.supabase.co/functions/v1/timer-push',
          headers := jsonb_build_object('Content-Type', 'application/json',
            'x-timer-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'timer_push_secret')),
          body := '{"only": "requests"}'::jsonb,
          timeout_milliseconds := 20000);
      exception when others then
        raise warning 'Request ping left for the every-minute job: %', sqlerrm;
      end;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists meal_requests_after_insert on meal_requests;
create trigger meal_requests_after_insert after insert on meal_requests for each row execute function meal_requests_after_insert();

-- A kid who takes a typed request back takes the wish back too. (Planning it or "No thanks" keeps the wish.)
create or replace function public.meal_requests_after_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.recipe_id is null and old.country is null and old.requested_by = auth.uid() and my_role() = 'kid' then
    delete from recipe_wishes w where w.household_id = old.household_id and w.requested_by = old.requested_by and lower(w.dish) = lower(old.dish);
  end if;
  return null;
end $$;
drop trigger if exists meal_requests_after_delete on meal_requests;
create trigger meal_requests_after_delete after delete on meal_requests for each row execute function meal_requests_after_delete();

-- Hands the waiting pings to the job, each at most twice and never to two runs at once. Old ones are left.
create or replace function public.claim_request_pings() returns setof request_pings
language sql security definer set search_path = public as $$
  update request_pings p set attempts = p.attempts + 1, claimed_at = now()
   where p.id in (select x.id from request_pings x
                   where x.sent_at is null and x.attempts < 2 and x.created_at > now() - interval '30 minutes'
                     and (x.claimed_at is null or x.claimed_at < now() - interval '45 seconds')
                   for update skip locked)
  returning p.*;
$$;
revoke all on function public.claim_request_pings() from public, anon, authenticated;
grant execute on function public.claim_request_pings() to service_role;

-- 4. Live updates for the wish list -----------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'recipe_wishes') then
    alter publication supabase_realtime add table public.recipe_wishes;
  end if;
end $$;

commit;

-- Check (should show 1, 1, 1, 3, 1)
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'meal_requests' and column_name = 'note') as request_note,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'recipe_wishes') as wish_list,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'request_pings') as pings,
  (select count(*) from pg_trigger where tgname in ('meal_requests_after_insert', 'meal_requests_after_delete', 'recipes_grant_wishes')) as helpers,
  (select count(*) from pg_policies where tablename = 'meal_requests' and policyname = 'family request') as who_can_ask;
