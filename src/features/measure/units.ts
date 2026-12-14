import type { Ingredient } from "../../lib/types";

/*
 * Servings scaler and Metric / Imperial switch. Display only: nothing here changes a saved recipe.
 * Every amount shown can be measured with a normal kitchen set:
 *  - cups in ¼ ⅓ ½ ⅔ ¾ (and whole), tbsp whole or ½, tsp ⅛ ¼ ½ ¾ or whole;
 *  - under ¼ cup → tbsp/tsp; over 3 tsp → tbsp; over 4 tbsp → cups; "⅓ cup + 1 tbsp" when that's closer;
 *  - metric: grams to 5 g (1 g under 20 g), ml to 5 ml, kg / L to one decimal;
 *  - whole things (eggs, onions, cans) stay whole, with a hint when it's in between;
 *  - "a pinch" and "to taste" never scale.
 * Spoons are 5 ml / 15 ml and a cup is 240 ml (16 tbsp), so ¼ cup is exactly 4 tbsp.
 */

export type Units = "metric" | "imperial" | "written";

const TSP = 5;
const TBSP = 15;
const CUP = 240;
const TSP_STEPS = [1 / 8, 1 / 4, 1 / 2, 3 / 4];
const TBSP_STEPS = [1 / 2];
const CUP_STEPS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4];

const GLYPH: [number, string][] = [
  [1 / 8, "⅛"], [1 / 4, "¼"], [1 / 3, "⅓"], [3 / 8, "⅜"], [1 / 2, "½"], [5 / 8, "⅝"], [2 / 3, "⅔"], [3 / 4, "¾"], [7 / 8, "⅞"],
];
const GLYPH_VALUE: Record<string, number> = Object.fromEntries(GLYPH.map(([v, g]) => [g, v]));

/** "1 1/2", "1½", "1.5", "3/4", "2" → a number; null when it isn't a plain amount ("a handful"). */
export function parseAmount(s: string): number | null {
  const m = /^(\d+(?:[.,]\d+)?)?\s*(?:(\d+)\s*\/\s*(\d+)|([⅛¼⅓⅜½⅝⅔¾⅞]))?$/.exec(s.trim());
  if (!m || (!m[1] && !m[2] && !m[4])) return null;
  let v = m[1] ? parseFloat(m[1].replace(",", ".")) : 0;
  if (m[2]) {
    if (Number(m[3]) === 0) return null;
    v += Number(m[2]) / Number(m[3]);
  }
  if (m[4]) v += GLYPH_VALUE[m[4]];
  return v;
}

/** A plain amount, or a range ("5-7", "2 to 3"). */
function parseQty(s: string): number[] | null {
  const parts = s.trim().split(/\s*(?:-|–|\bto\b)\s*/);
  if (parts.length > 2) return null;
  const nums = parts.map(parseAmount);
  return nums.every((n): n is number => n != null && n > 0) ? nums : null;
}

/** Nearest value made of a whole number plus one of `steps` (never zero: at least the smallest step). */
function snap(v: number, steps: number[]): number {
  const whole = Math.floor(v);
  const options = [0, ...steps, 1].map((s) => whole + s).filter((x) => x > 0);
  const best = options.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), options[0] ?? steps[0]);
  return best > 0 ? best : steps[0];
}

/** 1.5 → "1½", 0.333 → "⅓", 2 → "2" (the number should already be snapped). */
export function frac(v: number): string {
  const whole = Math.floor(v + 1e-6);
  const rest = v - whole;
  const glyph = rest > 0.01 ? GLYPH.reduce((a, b) => (Math.abs(b[0] - rest) < Math.abs(a[0] - rest) ? b : a))[1] : "";
  return `${whole || ""}${glyph}` || "0";
}

type Kind = "vol" | "mass" | "len";
type System = "metric" | "imperial" | "both";
interface UnitInfo {
  kind: Kind;
  /** millilitres, grams or centimetres in one of this unit */
  size: number;
  system: System;
  /** spoons/cups convert between each other; fl oz, pints and quarts keep their own unit */
  spoonCup: boolean;
}

const UNIT_TABLE: [RegExp, UnitInfo][] = [
  [/^(tsp|tsps|teaspoons?)\.?$/i, { kind: "vol", size: TSP, system: "both", spoonCup: true }],
  [/^(tbsp|tbsps|tbs|tablespoons?)\.?$/i, { kind: "vol", size: TBSP, system: "both", spoonCup: true }],
  [/^T$/, { kind: "vol", size: TBSP, system: "both", spoonCup: true }],
  [/^(cups?|c)\.?$/i, { kind: "vol", size: CUP, system: "imperial", spoonCup: true }],
  [/^(ml|mls|millilit(?:re|er)s?)\.?$/i, { kind: "vol", size: 1, system: "metric", spoonCup: false }],
  [/^(l|lit(?:re|er)s?)\.?$/i, { kind: "vol", size: 1000, system: "metric", spoonCup: false }],
  [/^(fl\.?\s*oz|fluid\s+ounces?)\.?$/i, { kind: "vol", size: 29.57, system: "imperial", spoonCup: false }],
  [/^(pints?|pt)\.?$/i, { kind: "vol", size: 473, system: "imperial", spoonCup: false }],
  [/^(quarts?|qt)\.?$/i, { kind: "vol", size: 946, system: "imperial", spoonCup: false }],
  [/^(g|gr|grams?|grammes?)\.?$/i, { kind: "mass", size: 1, system: "metric", spoonCup: false }],
  [/^(kg|kgs|kilos?|kilograms?)\.?$/i, { kind: "mass", size: 1000, system: "metric", spoonCup: false }],
  [/^(oz|ounces?)\.?$/i, { kind: "mass", size: 28.35, system: "imperial", spoonCup: false }],
  [/^(lb|lbs|pounds?)\.?$/i, { kind: "mass", size: 453.6, system: "imperial", spoonCup: false }],
  [/^(cm|centimet(?:re|er)s?)\.?$/i, { kind: "len", size: 1, system: "metric", spoonCup: false }],
  [/^(mm|millimet(?:re|er)s?)\.?$/i, { kind: "len", size: 0.1, system: "metric", spoonCup: false }],
  [/^(in|inch|inches|")\.?$/i, { kind: "len", size: 2.54, system: "imperial", spoonCup: false }],
];

function unitInfo(unit: string | null): UnitInfo | null {
  if (!unit) return null;
  return UNIT_TABLE.find(([re]) => re.test(unit.trim()))?.[1] ?? null;
}

// ── Volumes: cups, spoons and "⅓ cup + 1 tbsp" ──

interface Option {
  text: string;
  ml: number;
}
const err = (o: Option, ml: number) => Math.abs(o.ml - ml) / ml;
const pick = (ml: number, single: Option, combo: Option | null) =>
  // One measure unless a combination is clearly closer.
  combo && err(single, ml) > 0.06 && err(combo, ml) < err(single, ml) / 2 ? combo.text : single.text;

const tsp = (n: number): Option => ({ text: `${frac(n)} tsp`, ml: n * TSP });
const tbsp = (n: number): Option => ({ text: `${frac(n)} tbsp`, ml: n * TBSP });
const cups = (n: number): Option => ({ text: `${frac(n)} ${n > 1 ? "cups" : "cup"}`, ml: n * CUP });

/** The small part of a combination: tbsp, or tsp under a tablespoon. */
function smallPart(ml: number): Option | null {
  if (ml < TSP / 8) return null;
  if (ml < TBSP * 0.95) {
    const n = snap(ml / TSP, TSP_STEPS);
    return n >= 3 ? tbsp(1) : tsp(n);
  }
  return tbsp(snap(ml / TBSP, TBSP_STEPS));
}
const plus = (a: Option, b: Option | null): Option | null => (b ? { text: `${a.text} + ${b.text}`, ml: a.ml + b.ml } : null);

/** A volume as tsp, tbsp or cups — whichever a cook would reach for. */
export function spoonsOrCups(ml: number): string {
  if (ml < TBSP * 0.95) {
    const n = snap(ml / TSP, TSP_STEPS);
    if (n <= 3) return tsp(n).text; // over 3 tsp becomes tbsp below
  }
  if (ml < CUP / 4 + 2) {
    const n = snap(ml / TBSP, TBSP_STEPS);
    if (n <= 4) {
      const whole = Math.floor(ml / TBSP);
      return pick(ml, tbsp(n), whole >= 1 ? plus(tbsp(whole), smallPart(ml - whole * TBSP)) : null);
    }
  }
  const n = snap(ml / CUP, CUP_STEPS);
  // The biggest kitchen measure that fits, then spoons for the rest.
  // Try each cup measure that fits; prefer the closest, and tablespoons over teaspoons for the rest
  // ("¼ cup + 2 tbsp" rather than "⅓ cup + 2 tsp").
  const grid = [0, ...CUP_STEPS].map((s) => Math.floor(ml / CUP) + s).filter((c) => c >= 0.25 && c * CUP <= ml + 0.5);
  const combos = grid
    .filter((c) => ml - c * CUP <= 3 * TBSP + 1) // the spoon part is just a little extra
    .map((c) => plus(cups(c), smallPart(ml - c * CUP)))
    .filter((o): o is Option => !!o);
  const score = (o: Option) => err(o, ml) + (o.text.endsWith(" tsp") ? 0.02 : 0);
  const combo = combos.length ? combos.reduce((a, b) => (score(b) < score(a) ? b : a)) : null;
  return pick(ml, cups(n), combo);
}

function metricVolume(ml: number, fromSpoons: boolean): string {
  if (ml < TSP * 0.9 || (fromSpoons && ml < CUP / 4 + 2)) return spoonsOrCups(ml); // spoons are metric too
  if (ml < 995) return `${Math.max(5, Math.round(ml / 5) * 5)} ml`;
  return `${oneDecimal(ml / 1000)} L`;
}

// ── Weights and sizes ──

function metricMass(g: number): string {
  if (g < 20) return `${Math.max(1, Math.round(g))} g`;
  if (g < 995) return `${Math.round(g / 5) * 5} g`;
  return `${oneDecimal(g / 1000)} kg`;
}

function imperialMass(g: number): string {
  const oz = g / 28.35;
  if (oz < 15.5) return `${oz < 4 ? frac(snap(oz, [1 / 2])) : Math.round(oz)} oz`;
  const lb = oz / 16;
  const quarter = Math.round(lb * 4) / 4;
  if (Math.abs(quarter - lb) / lb <= 0.04) return `${frac(quarter)} lb`;
  let whole = Math.floor(lb);
  let rest = Math.round((lb - whole) * 16);
  if (rest === 16) {
    whole += 1;
    rest = 0;
  }
  return rest ? `${whole} lb ${rest} oz` : `${whole} lb`;
}

function metricLength(cm: number): string {
  if (cm < 1) return `${Math.max(1, Math.round(cm * 10))} mm`;
  return `${cm < 5 ? oneDecimal(Math.round(cm * 2) / 2) : Math.round(cm)} cm`;
}
function imperialLength(cm: number): string {
  const inches = cm / 2.54;
  return `${frac(snap(inches, inches < 3 ? [1 / 4, 1 / 2, 3 / 4] : [1 / 2]))} inch`;
}

const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);

// ── Whole things and things that never scale ──

/** "a pinch", "a dash", "to taste": the same however many you're feeding. */
const NEVER_SCALE = /^(pinch|pinches|dash|dashes|smidgen|splash|drizzle|dollop|sprinkle)$/i;
/** Just "to taste" / "as needed" (but "1 tbsp salt, plus more to taste" still scales). */
const TO_TASTE = /(^|,\s*)(to taste|as needed)\s*$/i;

/** Units you count: "1 can" → "2 cans". */
const COUNT_UNITS = /^(clove|sprig|sheet|can|tin|slice|piece|stalk|bunch|handful|packet|package|cube|head|stick|jar|bag|box|bottle|drop|knob|fillet|rasher|strip|sachet|envelope|leaf|leaves)(es|s)?$/i;
function countUnit(unit: string, n: number): string {
  const m = COUNT_UNITS.exec(unit.trim());
  if (!m) return unit;
  const one = m[1].toLowerCase() === "leaves" ? "leaf" : m[1];
  if (n <= 1) return one;
  if (one === "leaf") return "leaves";
  return /(ch|sh|s|x)$/i.test(one) ? `${one}es` : `${one}s`;
}

/** Whole numbers only, with a hint when it's in between: 1.5 eggs → "1" + "or 2 small". */
function wholeCount(v: number): { n: number; hint: string | null } {
  if (v < 0.75) return { n: 1, hint: `or use ${frac(snap(v, [1 / 4, 1 / 2, 3 / 4]))}` };
  const f = Math.floor(v);
  const rest = v - f;
  if (rest < 0.25) return { n: Math.max(1, f), hint: null };
  if (rest > 0.75) return { n: f + 1, hint: null };
  return f === 0 ? { n: 1, hint: null } : { n: f, hint: `or ${f + 1} small` };
}

/** "eggs" → "egg" for one, "egg" → "eggs" for more (last word only; left alone if unsure). */
function itemFor(item: string, n: number): string {
  if (/[,(]/.test(item)) return item;
  const m = /^(.*?)([A-Za-z]+)$/.exec(item);
  if (!m) return item;
  const [, head, word] = m;
  if (n <= 1) {
    if (/(ss|us|is)$/i.test(word) || !/s$/i.test(word)) return item;
    if (/(lea|loa|hal)ves$/i.test(word)) return head + word.slice(0, -3) + "f";
    if (/oes$/i.test(word)) return head + word.slice(0, -2);
    if (/(ch|sh|x)es$/i.test(word)) return head + word.slice(0, -2);
    return head + word.slice(0, -1);
  }
  if (/s$/i.test(word)) return item;
  if (/(ch|sh|x|o)$/i.test(word)) return `${head}${word}es`;
  return `${head}${word}s`;
}

// ── Putting it together ──

export interface Measured {
  amount: string;
  item: string;
  prep: string | null;
  /** e.g. "or 2 small", shown after the ingredient */
  hint: string | null;
  /** what the recipe says, for "show the original" */
  original: string;
  /** true when the amount differs from what's saved */
  changed: boolean;
}

/** An ingredient line, scaled by `factor` and shown in `units`. */
export function measureIngredient(ing: Ingredient, factor: number, units: Units): Measured {
  const original = [ing.qty, ing.unit].filter(Boolean).join(" ");
  const item = convertText(ing.item, units);
  const prep = ing.prep ? convertText(ing.prep, units) : null;
  const keep: Measured = { amount: original, item, prep, hint: null, original, changed: false };
  const qty = ing.qty ? parseQty(ing.qty) : null;
  if (!qty) return keep; // "a few", no amount: as written
  const info = unitInfo(ing.unit);
  const neverScale = (ing.unit && NEVER_SCALE.test(ing.unit.trim())) || TO_TASTE.test(ing.item) || TO_TASTE.test(ing.prep ?? "");
  const f = neverScale ? 1 : factor;
  const scaled = Math.abs(f - 1) > 0.001;
  const done = (amount: string, hint: string | null = null): Measured =>
    amount === original && !hint ? keep : { amount, item, prep, hint, original, changed: true };

  if (info && qty.length === 1) {
    const v = qty[0] * f * info.size; // ml, g or cm
    const target = units === "written" ? (info.system === "metric" ? "metric" : "imperial") : units;
    if (!scaled && (info.system === "both" || info.system === target)) {
      // Already right — but never show "1.5 tbsp": spoons and cups get kitchen fractions.
      if (info.spoonCup && /[.,]/.test(ing.qty!)) {
        const n = snap(qty[0], info.size === CUP ? CUP_STEPS : info.size === TBSP ? TBSP_STEPS : TSP_STEPS);
        if (Math.abs(n - qty[0]) < 0.01) return done(`${frac(n)} ${ing.unit}`);
      }
      return keep;
    }
    if (info.kind === "vol") {
      if (target === "metric") return done(metricVolume(v, info.system === "both"));
      if (!info.spoonCup && info.system === "imperial") return done(`${frac(snap(qty[0] * f, CUP_STEPS))} ${ing.unit}`);
      return done(spoonsOrCups(v));
    }
    if (info.kind === "mass") return done(target === "metric" ? metricMass(v) : imperialMass(v));
    return done(target === "metric" ? metricLength(v) : imperialLength(v));
  }
  if (!scaled) return keep;

  // A range of measured amounts: scale both ends in the same unit.
  if (info) return done(`${qty.map((n) => frac(snap(n * f, CUP_STEPS))).join("–")} ${ing.unit}`);
  // Whole things ("2 eggs", "1 can", "4 sprigs").
  if (qty.length === 2) {
    const [lo, hi] = qty.map((n) => wholeCount(n * f).n);
    return done([lo === hi ? lo : `${lo}–${hi}`, ing.unit ? countUnit(ing.unit, hi) : ""].filter(Boolean).join(" "));
  }
  const { n, hint } = wholeCount(qty[0] * f);
  const out = done([n, ing.unit ? countUnit(ing.unit, n) : ""].filter(Boolean).join(" "), hint);
  return ing.unit ? out : { ...out, item: itemFor(item, n) };
}

// ── Temperatures and sizes written in steps ("200°C", "2-inch pieces", "20 cm from the grill") ──

const TEMP = /(\d{2,3})\s*(?:°\s*|º\s*|degrees?\s+)(C|F|Celsius|Fahrenheit)\b/gi;
const LENGTH = /(\d+(?:\.\d+)?|\d+\s*\/\s*\d+)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?(\s*|-)(cm|centimet(?:re|er)s?|mm|inch(?:es)?|")(?![a-z])/gi;

function toF(c: number) {
  const f = (c * 9) / 5 + 32;
  return c >= 120 ? Math.round(f / 25) * 25 : Math.round(f / 5) * 5; // oven dials: 350, 400, 425
}
function toC(f: number) {
  const c = ((f - 32) * 5) / 9;
  return f >= 250 ? Math.round(c / 10) * 10 : Math.round(c);
}

/** Converts oven temperatures and sizes in a step or prep note. Amounts in steps stay as written. */
export function convertText(text: string, units: Units): string {
  if (units === "written" || !text) return text;
  return text
    .replace(TEMP, (all, n: string, u: string) => {
      const isF = u[0].toUpperCase() === "F";
      if (units === "metric" && isF) return `${toC(Number(n))}°C`;
      if (units === "imperial" && !isF) return `${toF(Number(n))}°F`;
      return all;
    })
    .replace(LENGTH, (all, a: string, b: string | undefined, _sep: string, u: string) => {
      const metric = /^(cm|centi|mm|milli)/i.test(u);
      if ((units === "metric") === metric) return all;
      const size = /^(mm|milli)/i.test(u) ? 0.1 : metric ? 1 : 2.54;
      const show = (s: string) => {
        const cm = (parseAmount(s) ?? 0) * size;
        return units === "metric" ? metricLength(cm) : imperialLength(cm);
      };
      if (!b) return show(a);
      const hi = show(b);
      const unit = hi.slice(hi.lastIndexOf(" "));
      return `${show(a).replace(unit, "")}–${hi}`;
    });
}
