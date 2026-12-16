import test from "node:test";
import assert from "node:assert/strict";
import { friendlyLine, greeting, headsUp } from "../src/features/kitchen/words.ts";
import { pingText } from "../supabase/functions/timer-push/requests.ts";

const stew = { title: "Beef Stew", tags: ["slow_cooker"], cookMin: 480 };
const at = (h: number, m = 0) => h * 60 + m;

test("the greeting follows the time of day", () => {
  assert.deepEqual([3, 7, 12, 17, 23].map(greeting), ["Hello, night owl", "Good morning", "Good afternoon", "Good evening", "Good evening"]);
  for (let h = 0; h < 24; h++) for (let d = 1; d <= 31; d++) assert.ok(friendlyLine(h, d));
});

test("slow cooker first, then a busy night, then nothing", () => {
  const base = { dinnerTime: "17:30", busy: true, dinner: [stew] };
  assert.equal(headsUp({ ...base, nowMin: at(8) })?.text, "Start the Beef Stew by 9:30");
  assert.equal(headsUp({ ...base, nowMin: at(11) })?.text, "Busy night: dinner's at 5:30");
  assert.equal(headsUp({ ...base, dinner: [], nowMin: at(11) })?.text, "Busy night: quick meals first");
  assert.equal(headsUp({ ...base, busy: false, nowMin: at(11) }), null);
  assert.equal(headsUp({ ...base, nowMin: at(18) }), null);
  assert.equal(headsUp({ ...base, dinnerTime: null, nowMin: at(8) })?.text, "Start the Beef Stew by 9:30");
});

test("the request notification", () => {
  const p = { requester_name: "Nomi", what: "Beef Stew", country: null, note: null };
  assert.equal(pingText(p).title, "Nomi asked for Beef Stew 🍲");
  assert.equal(pingText({ ...p, note: "extra carrots" }).body, "“extra carrots”");
  assert.equal(pingText({ ...p, what: "Lomo saltado", country: "PE" }).title, "Nomi asked for a Peru night 🌍");
  assert.equal(pingText({ ...p, what: null, country: "IT" }).title, "Nomi asked for an Italy night 🌍");
});
