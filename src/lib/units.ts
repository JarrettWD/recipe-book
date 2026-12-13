import type { Extraction, Ingredient } from "./types";

/*
 * One spelling for each unit: tsp, tbsp, cup/cups, ml, L, g, kg, oz, lb, pinch, pkg, clove/cloves,
 * can/cans (plus "fl oz"). Only the spelling changes — never the amount or the measuring system:
 * cups stay cups, grams stay grams.
 *
 * A lone capital "T" is tbsp and a lone small "t" is tsp, as in old family recipes. Run on every
 * import (link, photo, PDF) and whenever a recipe is saved.
 */

/** Lowercase spelling (dots removed) → standard. "cup", "clove" and "can" become plural when needed. */
const LOOKUP: Record<string, string> = {};
const add = (std: string, ...names: string[]) => names.forEach((n) => (LOOKUP[n] = std));
add("tsp", "tsp", "tsps", "tspn", "tspns", "teaspoon", "teaspoons", "teaspoonful", "teaspoonfuls", "tea spoon", "tea spoons");
add("tbsp", "tbsp", "tbsps", "tbs", "tbsn", "tbl", "tbls", "tblsp", "tblsps", "tblspn", "tb", "tablespoon", "tablespoons", "tablespoonful", "tablespoonfuls", "table spoon", "table spoons");
add("cup", "c", "cup", "cups", "cp", "cps");
add("ml", "ml", "mls", "milliliter", "milliliters", "millilitre", "millilitres");
add("L", "l", "ls", "ltr", "ltrs", "liter", "liters", "litre", "litres");
add("g", "g", "gs", "gr", "grs", "grm", "grms", "gm", "gms", "gram", "grams", "gramme", "grammes");
add("kg", "kg", "kgs", "kilo", "kilos", "kilogram", "kilograms", "kilogramme", "kilogrammes");
add("oz", "oz", "ozs", "ounce", "ounces");
add("fl oz", "fl oz", "floz", "fl ozs", "fluid ounce", "fluid ounces", "fluid oz");
add("lb", "lb", "lbs", "pound", "pounds");
add("pinch", "pinch", "pinches", "pn");
add("pkg", "pkg", "pkgs", "pk", "pks", "pkt", "pkts", "pack", "packs", "package", "packages", "packet", "packets");
add("clove", "clove", "cloves");
add("can", "can", "cans");

const PLURAL: Record<string, string> = { cup: "cups", clove: "cloves", can: "cans" };

/** Spelled-out units that can safely be taken off the front of an ingredient ("2 | | tablespoons butter"). */
const LEADING = new Set([
  "teaspoon", "teaspoons", "tablespoon", "tablespoons", "cup", "cups", "tsp", "tbsp",
  "milliliters", "millilitres", "liters", "litres", "grams", "kilograms", "ounces", "pounds", "lbs",
  "pinch", "package", "packages", "packet", "packets",
]);

const FRACTIONS: Record<string, number> = { "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875 };

/** The largest amount in a quantity ("1 1/2" → 1.5, "2-3" → 3, "½" → 0.5); null if it isn't a number. */
export function amount(qty: string | null | undefined): number | null {
  if (!qty) return null;
  const parts = qty.replace(/[½⅓⅔¼¾⅛⅜⅝⅞]/g, (f) => ` ${FRACTIONS[f]}`).split(/\s*(?:-|–|to|or)\s*/i);
  let best: number | null = null;
  for (const p of parts) {
    let total = 0;
    let any = false;
    for (const tok of p.trim().split(/\s+/)) {
      const frac = /^(\d+)\/(\d+)$/.exec(tok);
      if (frac && +frac[2]) (total += +frac[1] / +frac[2]), (any = true);
      else if (/^\d*\.?\d+$/.test(tok)) (total += parseFloat(tok)), (any = true);
      else if (tok) return best;
    }
    if (any) best = Math.max(best ?? 0, total);
  }
  return best;
}

/** One unit's standard spelling, or null if it isn't one we know (then it's left as written). */
export function standardUnit(unit: string, qty?: string | null): string | null {
  const raw = unit.trim();
  if (!raw) return null;
  const bare = raw.replace(/\./g, "").replace(/\s+/g, " ").trim();
  let std: string | undefined;
  if (bare === "T" || bare === "Tb") std = "tbsp";
  else if (bare === "t") std = "tsp";
  else std = LOOKUP[bare.toLowerCase()];
  if (!std) return null;
  const plural = PLURAL[std];
  if (plural) {
    const n = amount(qty);
    const many = n == null ? /s$/i.test(bare) : n > 1;
    return many ? plural : std;
  }
  return std;
}

/**
 * Tidies one ingredient's unit spelling. Also handles a unit Claude left in the amount ("2 TBS" with
 * no unit) or at the start of the ingredient ("tablespoons butter"). `keepLoneT` leaves a lone T/t
 * as written (when its case was unclear in handwriting and it's waiting for a check).
 */
export function tidyIngredient(i: Ingredient, keepLoneT = false): Ingredient {
  let { qty, unit, item } = i;
  // "2 TBS" all in the amount
  if (!unit && qty) {
    const m = /^([\d\s./½⅓⅔¼¾⅛⅜⅝⅞–-]+?)\s*([A-Za-z][A-Za-z. ]*)$/.exec(qty.trim());
    if (m && standardUnit(m[2], m[1])) [qty, unit] = [m[1].trim(), m[2]];
  }
  // "tablespoons butter" / "pinch of salt"
  if (!unit && item) {
    const m = /^([A-Za-z]+)\.?\s+(?:of\s+)?(.+)$/.exec(item.trim());
    if (m && LEADING.has(m[1].toLowerCase())) [unit, item] = [m[1], m[2]];
  }
  if (unit) {
    const bare = unit.replace(/\./g, "").trim();
    if (!(keepLoneT && (bare === "T" || bare === "t"))) {
      // "heaped tablespoons" → "heaped tbsp": tidy the measuring word, keep the describing words.
      const words = unit.trim().split(/\s+/);
      const whole = standardUnit(unit, qty);
      if (whole) unit = whole;
      else if (words.length > 1) {
        const last = standardUnit(words[words.length - 1], qty);
        if (last) unit = [...words.slice(0, -1), last].join(" ");
      }
    }
  }
  return { ...i, qty, unit: unit || null, item };
}

export function tidyIngredients(list: Ingredient[]): Ingredient[] {
  return list.map((i) => tidyIngredient(i));
}

/** Tidies an import before review. A lone T/t that Claude marked unsure stays as written, in yellow. */
export function tidyExtraction<X extends Extraction>(x: X): X {
  const unsureUnit = new Set((x.uncertain ?? []).filter((u) => /^ingredients\.\d+\.unit$/.test(u.field)).map((u) => +u.field.split(".")[1]));
  return { ...x, ingredients: (x.ingredients ?? []).map((ing, n) => tidyIngredient(ing, unsureUnit.has(n))) };
}

/** "2 TBS" → "2 tbsp", for showing what a cleanup changed. */
export const unitLine = (i: Ingredient) => [i.qty, i.unit, i.item].filter(Boolean).join(" ");
