import test from "node:test";
import assert from "node:assert/strict";
import { nightLabel, requestNights, wantedNight } from "../src/features/plan/week.ts";
import { pingText } from "../supabase/functions/timer-push/requests.ts";

test("Which night?: 14 nights from tonight, over a year's end too", () => {
  const nights = requestNights("2026-12-22");
  assert.equal(nights.length, 14);
  assert.deepEqual([nights[0], nights[13]], ["2026-12-22", "2027-01-04"]);
  assert.match(nightLabel("2026-12-25"), /^\S+ 25$/);
});

test("a night that has passed is any night; tonight still counts", () => {
  assert.equal(wantedNight("2026-12-21", "2026-12-22"), null);
  assert.equal(wantedNight("2026-12-22", "2026-12-22"), "2026-12-22");
  assert.equal(wantedNight(null, "2026-12-22"), null);
});

test("the ping says which night", () => {
  const p = { requester_name: "Nomi", what: "Tacos", country: null, note: null };
  assert.equal(pingText({ ...p, wanted_day: "2026-12-25" }).title, "Nomi asked for Tacos for Fri 25 🍲");
  assert.equal(pingText(p).title, "Nomi asked for Tacos 🍲");
  assert.equal(pingText({ ...p, country: "PE", wanted_day: "2026-12-25" }).title, "Nomi asked for a Peru night for Fri 25 🌍");
});
