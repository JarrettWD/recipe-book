/*
 * Slow-cooker reminders (part of timer-push, so they ride on the same every-minute job).
 * On the morning of a day with a 🍲 recipe on the plan, the people chosen on the planner get
 * "Start the Beef Stew by 9:30 to eat at 5:30": start time = dinner time − the recipe's cook time.
 * Sent at 7:00 (or 30 minutes before the start, if that's earlier); a dish planned later in the day
 * gets its reminder straight away, as long as it's before dinner. Each phone gets one reminder for each
 * planned dish (cooker_reminders): claimed first, so two runs can't both send it, and marked as sent only
 * when the phone's notification service accepted it. If that fails, the next run (a minute later) tries once more.
 */
// deno-lint-ignore-file no-explicit-any
import { sendPush, type PushSubscriptionJSON, type Vapid } from "./webpush.ts";

const SEND_AT_MIN = 7 * 60;
const EARLY_MIN = 30;

/** The date (yyyy-mm-dd) and minutes since midnight now, in a time zone. */
export function localNow(tz: string, now = new Date()): { day: string; min: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  } catch {
    return localNow("UTC", now);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, min: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

/** 570 -> "9:30", 1050 -> "5:30" (the way the family says it); with am/pm when asked. */
export function clock(min: number, ampm = false): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60) % 12 || 12;
  return `${h}:${String(m % 60).padStart(2, "0")}${ampm ? (m < 720 ? " am" : " pm") : ""}`;
}

/** "8 hours", "4½ hours", "90 minutes" */
function howLong(min: number): string {
  if (min < 120) return `${min} minutes`;
  const h = Math.floor(min / 60);
  const half = min % 60 >= 30;
  return `${h}${half ? "½" : ""} hours`;
}

/** What to send for one slow-cooker dish, or null when it isn't time (yet, or any more). */
export function reminderFor(opts: { nowMin: number; dinnerMin: number; cookMin: number | null; title: string }):
  { title: string; body: string } | null {
  const { nowMin, dinnerMin, cookMin, title } = opts;
  if (nowMin >= dinnerMin) return null; // too late for today
  const start = cookMin ? dinnerMin - cookMin : null;
  const sendAt = start === null ? SEND_AT_MIN : Math.min(SEND_AT_MIN, start - EARLY_MIN);
  if (nowMin < Math.max(0, sendAt)) return null;
  // A very early start ("by 5:30 to eat at 5:30") needs am/pm to make sense.
  const ampm = start !== null && start < 6 * 60;
  const at = (min: number) => clock(min, ampm);
  const body =
    start === null ? `Start the ${title} this morning to eat at ${clock(dinnerMin)}.`
      : nowMin <= start ? `Start the ${title} by ${at(start)} to eat at ${at(dinnerMin)}.`
      : `Start the ${title} as soon as you can: it needs about ${howLong(cookMin!)}, and dinner's at ${clock(dinnerMin)}.`;
  return { title: "🍲 Slow cooker time!", body };
}

export async function cookerReminders(db: any, vapid: Vapid): Promise<string[]> {
  const out: string[] = [];
  const { data: settings, error } = await db
    .from("plan_settings")
    .select("household_id, dinner_time, time_zone, remind_profiles")
    .neq("remind_profiles", "{}");
  if (error) return [`reminders: couldn't read settings: ${error.message}`];

  for (const s of (settings ?? []) as { household_id: string; dinner_time: string; time_zone: string; remind_profiles: string[] }[]) {
    const { day, min: nowMin } = localNow(s.time_zone);
    const [dh, dm] = String(s.dinner_time).split(":").map(Number);
    const dinnerMin = dh * 60 + (dm || 0);
    if (nowMin >= dinnerMin) continue;

    const { data: rows, error: rowsErr } = await db
      .from("meal_plan")
      .select("id, recipe_id, recipes(title, cook_min, total_min, weeknight_tags)")
      .eq("household_id", s.household_id)
      .eq("day", day)
      .eq("slot", "dinner")
      .not("recipe_id", "is", null);
    if (rowsErr) {
      out.push(`reminders ${s.household_id}: ${rowsErr.message}`);
      continue;
    }
    for (const row of (rows ?? []) as any[]) {
      const r = row.recipes;
      if (!r || !(r.weeknight_tags ?? []).includes("slow_cooker")) continue;
      const msg = reminderFor({ nowMin, dinnerMin, cookMin: r.cook_min ?? r.total_min ?? null, title: r.title });
      if (!msg) continue;

      // The chosen people's phones with reminders on (only people still in this family).
      const { data: devices, error: devErr } = await db
        .from("push_devices")
        .select("endpoint, subscription, profiles!inner(household_id)")
        .in("profile_id", s.remind_profiles)
        .eq("reminders", true)
        .eq("profiles.household_id", s.household_id);
      if (devErr) out.push(`reminder ${row.id}: couldn't read the phones: ${devErr.message}`);
      for (const d of (devices ?? []) as { endpoint: string; subscription: PushSubscriptionJSON }[]) {
        const { data: mine, error: claimErr } = await db.rpc("claim_cooker_reminder", { p_meal: row.id, p_endpoint: d.endpoint });
        if (claimErr) out.push(`reminder ${row.id}: couldn't claim it: ${claimErr.message}`);
        if (mine !== true) continue; // sent already, being sent, or failed twice
        let outcome: string;
        try {
          const res = await sendPush(d.subscription, { kind: "reminder", id: row.id, ...msg, url: `/recipe-book/book/${row.recipe_id}` }, vapid, 4 * 3600);
          if (res.gone) await db.from("push_devices").delete().eq("endpoint", d.endpoint);
          if (res.ok) {
            const { error } = await db.from("cooker_reminders").update({ sent_at: new Date().toISOString() }).eq("meal_plan_id", row.id).eq("endpoint", d.endpoint);
            outcome = error ? `sent, but not marked: ${error.message}` : "sent";
          } else outcome = `push service said ${res.status} ${res.detail}`;
        } catch (e) {
          outcome = `failed: ${(e as Error).message}`;
        }
        out.push(`reminder ${row.id}: "${msg.body}" ${outcome}`);
      }
    }
  }
  return out;
}
