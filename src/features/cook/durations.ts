/*
 * Finds cooking times in a method step: "simmer 20 minutes", "bake 1 hr 15 min", "rest 5-10 minutes"
 * (a range uses the longer time), "1½ hours", "an hour", "half an hour", "30 secs".
 */

export interface Duration {
  sec: number;
  /** As shown on the button: "20 min", "1 hr 15 min" */
  label: string;
}

const WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, fifty: 50, sixty: 60,
};
const FRAC: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };

// One amount: "20", "1.5", "1 1/2", "1½", "½", "twenty", "an"
const NUM = String.raw`(?:\d+(?:\.\d+)?(?:\s*[½¼¾⅓⅔]|\s+\d\/\d)?|\d\/\d|[½¼¾⅓⅔]|${Object.keys(WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const HOUR = String.raw`(?:hours?|hrs?|h)`;
const MIN = String.raw`(?:minutes?|mins?|m)`;
const SEC = String.raw`(?:seconds?|secs?|s)`;
const RANGE = String.raw`(?:\s*(?:-|–|—|to|or)\s*)`;
const UNIT = String.raw`(${HOUR}|${MIN}|${SEC})`;

// "1 hr 15 min", "1 hour and 15 minutes", "5-10 minutes", "half an hour", "1½ hours"
const PATTERN = new RegExp(
  String.raw`(?<![\w.])(?:(half)\s+an?\s+hour|(${NUM})(?:${RANGE}(${NUM}))?\s*-?\s*${UNIT}(?:\s*(?:and\s+|,\s*)?(${NUM})\s*${UNIT})?)(?![a-z])`,
  "gi",
);

function num(s: string): number {
  const t = s.trim().toLowerCase();
  if (t in WORDS) return WORDS[t];
  if (t in FRAC) return FRAC[t];
  let total = 0;
  for (const part of t.split(/\s+/)) {
    const f = /^(\d+)\/(\d+)$/.exec(part);
    if (f) total += +f[1] / +f[2];
    else {
      const m = /^(\d+(?:\.\d+)?)([½¼¾⅓⅔])?$/.exec(part);
      if (m) total += parseFloat(m[1]) + (m[2] ? FRAC[m[2]] : 0);
      else if (part in FRAC) total += FRAC[part];
    }
  }
  return total;
}

function unitSec(u: string): number {
  const x = u.toLowerCase();
  if (/^h/.test(x)) return 3600;
  if (/^m/.test(x)) return 60;
  return 1;
}

export function durationLabel(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  const parts = [];
  if (h) parts.push(`${h} hr`);
  if (m) parts.push(`${m} min`);
  if (s && !h) parts.push(`${s} sec`);
  return parts.join(" ") || "0 sec";
}

/** Every distinct time in the step, in order. A lone "m", "h" or "s" only counts after digits ("20m"). */
export function findDurations(text: string): Duration[] {
  const out: Duration[] = [];
  for (const m of text.matchAll(PATTERN)) {
    let sec: number;
    if (m[1]) sec = 1800;
    else {
      const unit = m[4];
      // "a m", "two s" etc. are words, not times: single-letter units need a number in digits
      if (unit.length === 1 && !/\d$/.test((m[3] ?? m[2]).trim())) continue;
      const amount = Math.max(num(m[2]), m[3] ? num(m[3]) : 0);
      sec = amount * unitSec(unit);
      if (m[5] && m[6]) sec += num(m[5]) * unitSec(m[6]);
    }
    sec = Math.round(sec);
    if (sec < 5 || sec > 24 * 3600) continue;
    if (!out.some((d) => d.sec === sec)) out.push({ sec, label: durationLabel(sec) });
  }
  return out;
}
