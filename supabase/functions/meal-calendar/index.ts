/*
 * meal-calendar: the meal plan as a private calendar feed (.ics), for Google Calendar and other
 * calendar apps ("Other calendars → + → From URL").
 *
 * GET /functions/v1/meal-calendar/family-meals.ics?token=<64 letters and digits>
 *
 * The long secret token in the link is the only key: calendar apps can't sign in. It's looked up in
 * calendar_feeds (only the owner can see or reset it, in the app). A wrong or reset token gets "Not
 * found". The feed only ever reads the meal plan: each planned day from 2 weeks ago to 8 weeks ahead
 * becomes an all-day event, "Dinner: Beef Stew + Garlic bread".
 */
import { createClient } from "npm:@supabase/supabase-js@2.119.2";

const APP_URL = Deno.env.get("APP_URL") ?? "https://jarrettwd.github.io/recipe-book";
const PAST_DAYS = 14;
const FUTURE_DAYS = 56;

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });

/** "YYYY-MM-DD" n days from today (UTC). */
function dayFromToday(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const compact = (day: string) => day.replaceAll("-", "");
function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Calendar text: backslash, semicolon, comma and new lines are escaped. */
const text = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Calendar lines may be at most 75 bytes; longer ones continue on the next line after a space. */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

type Dish = { day: string; title: string; servings: number | null; position: number; updated_at: string; recipes: { servings: number | null } | null };

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) return notFound();

  const feed = await admin.from("calendar_feeds").select("household_id").eq("token", token).maybeSingle();
  if (feed.error) return new Response("Couldn't read the calendar", { status: 500 });
  if (!feed.data) return notFound();
  const household = feed.data.household_id as string;

  const { data, error } = await admin
    .from("meal_plan")
    .select("day, title, servings, position, updated_at, recipes(servings)")
    .eq("household_id", household)
    .eq("slot", "dinner")
    .gte("day", dayFromToday(-PAST_DAYS))
    .lte("day", dayFromToday(FUTURE_DAYS))
    .order("day")
    .order("position")
    .order("updated_at");
  if (error) return new Response("Couldn't read the meal plan", { status: 500 });

  const byDay = new Map<string, Dish[]>();
  for (const d of (data ?? []) as unknown as Dish[]) byDay.set(d.day, [...(byDay.get(d.day) ?? []), d]);

  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Family Recipe Book//Meal plan//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Family meal plan",
    "X-WR-CALDESC:Dinners from the Family Recipe Book",
    "REFRESH-INTERVAL;VALUE=DURATION:PT4H",
    "X-PUBLISHED-TTL:PT4H",
  ];
  for (const [day, dishes] of byDay) {
    const changed = dishes.map((d) => d.updated_at).sort().at(-1)!;
    const details = dishes.map((d) => {
      const serves = d.servings ?? d.recipes?.servings;
      return d.recipes && serves ? `${d.title} (serves ${serves})` : d.title;
    });
    lines.push(
      "BEGIN:VEVENT",
      `UID:dinner-${day}-${household}@family-recipe-book`,
      `DTSTAMP:${stamp}`,
      `LAST-MODIFIED:${new Date(changed).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`,
      `DTSTART;VALUE=DATE:${compact(day)}`,
      `DTEND;VALUE=DATE:${compact(nextDay(day))}`,
      `SUMMARY:${text(`Dinner: ${dishes.map((d) => d.title).join(" + ")}`)}`,
      `DESCRIPTION:${text(`${details.join("\n")}\n\nThe plan: ${APP_URL}/plan?week=${mondayOf(day)}`)}`,
      `URL:${APP_URL}/plan?week=${mondayOf(day)}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");

  const body = lines.map(fold).join("\r\n") + "\r\n";
  return new Response(req.method === "HEAD" ? null : body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="family-meals.ics"',
      "Cache-Control": "private, max-age=300",
    },
  });
});
