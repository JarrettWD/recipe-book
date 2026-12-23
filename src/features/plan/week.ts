/* Weeks run Monday to Sunday, in the phone's own time zone. Dates are kept as "YYYY-MM-DD". */

export const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function fromIso(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: string, n: number): string {
  const d = fromIso(s);
  d.setDate(d.getDate() + n);
  return iso(d);
}

/** The Monday of the week a date is in. */
export function mondayOf(d: Date = new Date()): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return iso(x);
}

/** A "?week=" value, or this week if it's missing or not a date. */
export function weekFrom(param: string | null): string {
  return param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? mondayOf(fromIso(param)) : mondayOf();
}

export const weekDays = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

/** "Mon 14 Dec" (in the phone's language) */
export const dayLabel = (s: string, weekday: "short" | "long" = "short") =>
  fromIso(s).toLocaleDateString(undefined, { weekday, day: "numeric", month: "short" });

/** "14–20 Dec", "29 Dec – 4 Jan" */
export function weekLabel(monday: string): string {
  const a = fromIso(monday);
  const b = fromIso(addDays(monday, 6));
  const day = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric" });
  const month = (d: Date) => d.toLocaleDateString(undefined, { month: "short" });
  return a.getMonth() === b.getMonth() ? `${day(a)}–${day(b)} ${month(b)}` : `${day(a)} ${month(a)} – ${day(b)} ${month(b)}`;
}

/** "This week", "Next week", "Last week", or the dates. */
export function weekName(monday: string): string {
  const now = mondayOf();
  if (monday === now) return "This week";
  if (monday === addDays(now, 7)) return "Next week";
  if (monday === addDays(now, -7)) return "Last week";
  return weekLabel(monday);
}

/** Under the week's name: the dates for "This week" etc., or the year for other weeks. */
export function weekSub(monday: string): string {
  const name = weekName(monday);
  return name === weekLabel(monday) ? String(fromIso(addDays(monday, 6)).getFullYear()) : weekLabel(monday);
}

// ───────────── Requests: "Which night?" ─────────────

/** How many nights can be asked for: tonight and the next 13. */
export const REQUEST_NIGHTS = 14;
export const requestNights = (today = iso(new Date())) => Array.from({ length: REQUEST_NIGHTS }, (_, i) => addDays(today, i));

/** "Fri 26" */
export const nightLabel = (s: string) => `${fromIso(s).toLocaleDateString(undefined, { weekday: "short" })} ${fromIso(s).getDate()}`;

/** The night a request is for, or null for "Any night": none was chosen, or it has passed. */
export const wantedNight = (day: string | null | undefined, today = iso(new Date())): string | null => (day && day >= today ? day : null);
