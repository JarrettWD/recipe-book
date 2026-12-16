/* What the welcome screen says, worked out from the time and today's plan. Kept apart so it can be tested. */

export type Line = { emoji: string; text: string };

export function greeting(hour: number): string {
  if (hour < 5) return "Hello, night owl";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

const LINES = {
  morning: ["The kettle's on and the aprons are clean!", "Rise and shine, it's a good day to cook!", "I smell pancakes. Or is that just me?"],
  afternoon: ["My antlers say it's nearly snack time!", "What shall we cook up today?", "The spoons are ready when you are!"],
  evening: ["The kitchen's warm and the stove is ready!", "Who's hungry? I'm always hungry!", "Time for something yummy!"],
  night: ["Shhh, the spoons are sleeping!", "Dreaming about tomorrow's breakfast?"],
};

/** One friendly line, the same for that part of the day. */
export function friendlyLine(hour: number, dayOfMonth: number): string {
  const list = hour < 5 || hour >= 21 ? LINES.night : hour < 12 ? LINES.morning : hour < 17 ? LINES.afternoon : LINES.evening;
  return list[dayOfMonth % list.length];
}

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
};
const clock = (min: number) => `${Math.floor(min / 60) % 12 || 12}:${String(min % 60).padStart(2, "0")}`;

/** A heads-up that matters now: a slow-cooker dish still to start, or a busy night. */
export function headsUp(opts: {
  nowMin: number;
  dinnerTime: string | null;
  busy: boolean;
  dinner: { title: string; tags: string[]; cookMin: number | null }[];
}): Line | null {
  const { nowMin, busy, dinner } = opts;
  const eat = minutes(opts.dinnerTime ?? "17:30");
  if (nowMin >= eat) return null;
  const starts = dinner
    .filter((d) => d.tags.includes("slow_cooker") && d.cookMin && eat - d.cookMin >= nowMin)
    .map((d) => ({ title: d.title, at: eat - d.cookMin! }))
    .sort((a, b) => a.at - b.at);
  if (starts.length) return { emoji: "🍲", text: `Start the ${starts[0].title} by ${clock(starts[0].at)}` };
  if (busy) return { emoji: "⚽", text: dinner.length ? `Busy night: dinner's at ${clock(eat)}` : "Busy night: quick meals first" };
  return null;
}
