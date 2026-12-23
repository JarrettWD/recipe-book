-- ===========================================================================
-- "Which night?": a preferred day on dinner requests
--
-- Run once in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
--
-- What it changes:
--   1. Requests (meal_requests) get one new, optional box: wanted_day, the
--      night they'd like it. Empty means "Any night". A day that's already
--      gone, or more than two weeks away, is saved as "Any night".
--   2. set_request_day (new): lets the person who asked change the night while
--      the request is still waiting. They can't change anything else, or
--      anyone else's request.
--   3. The phone pings (request_pings) get the same box, so the ping can say
--      "Nomi asked for Tacos for Fri 26".
--
-- No recipes, plans or existing requests are changed or deleted: requests that
-- are waiting now simply become "Any night". Safe to run again.
-- ===========================================================================

begin;

-- 1. The night they'd like ---------------------------------------------------------------
alter table meal_requests add column if not exists wanted_day date;
alter table request_pings add column if not exists wanted_day date;

-- A day from today to two weeks ahead, else empty ("Any night"). One day of slack either way,
-- because the database's clock is in another time zone.
create or replace function public.request_day_ok(d date) returns date
language sql stable set search_path = public as $$
  select case when d between current_date - 1 and current_date + 14 then d end;
$$;

-- (The same as before, plus the wanted_day line.)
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
  new.wanted_day := request_day_ok(new.wanted_day);
  new.created_at := now();
  return new;
end;
$$;

-- 2. Changing the night while it's waiting ---------------------------------------------------
-- True when it was changed; false when the request is gone (planned, or turned down).
create or replace function public.set_request_day(p_request uuid, p_day date) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update meal_requests set wanted_day = request_day_ok(p_day)
   where id = p_request and requested_by = auth.uid() and household_id = my_household()
     and my_role() in ('owner', 'editor', 'kid');
  return found;
end $$;
revoke all on function public.set_request_day(uuid, date) from public, anon;
grant execute on function public.set_request_day(uuid, date) to authenticated;

-- 3. The night in the ping -------------------------------------------------------------------
-- (The same as before, plus wanted_day.)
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
      insert into request_pings (household_id, requested_by, requester_name, what, country, note, wanted_day)
      values (new.household_id, new.requested_by, coalesce(new.requester_name, ''), label, new.country, new.note, new.wanted_day);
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

commit;

-- Check (should show 1, 1, 1)
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'meal_requests' and column_name = 'wanted_day') as request_night,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'request_pings' and column_name = 'wanted_day') as ping_night,
  (select count(*) from pg_proc where proname = 'set_request_day') as change_night;
