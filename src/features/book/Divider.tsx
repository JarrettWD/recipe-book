import type { BookRecipe } from "../../lib/types";
import { WorldMap } from "../passport/WorldMap";
import { countryByCode, flagOf } from "../passport/countries";

/*
 * The top of a page that opens a section of the book. Chapters view: the chapter's name in its colour.
 * Cuisine view: the country's flag and a small map with a pin; "Around the world" holds recipes that don't
 * say where they're from yet. The list of recipes under it is made of the Contents' lines (Contents.tsx).
 * Padding only, no margins (see PageBlocks).
 */

/** A chapter's colour, darkened just enough to read as large text on the cream paper. */
export function readableColour(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#2A211C";
  let rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  const light = (c: number[]) => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const paper = light([251, 246, 236]);
  while ((paper + 0.05) / (light(rgb) + 0.05) < 4) rgb = rgb.map((v) => Math.floor(v * 0.95));
  return `rgb(${rgb.join(", ")})`;
}

export function DividerHero({ recipe }: { recipe: BookRecipe }) {
  const d = recipe.divider!;
  const c = countryByCode(d.country);
  const n = recipe.contents?.filter((r) => r.kind === "recipe").length ?? 0;
  const count = `${n} ${n === 1 ? "recipe" : "recipes"}`;
  if (d.colour) {
    return (
      <div className="flex flex-col items-center pt-8 pb-3 text-center">
        <span aria-hidden className="block h-4 w-32 rounded-full border border-ink/15" style={{ background: d.colour }} />
        <h2 className="max-w-full pt-5 font-display text-[2.75rem] leading-tight font-semibold text-balance break-words" style={{ color: readableColour(d.colour) }}>{recipe.title}</h2>
        <p className="pt-1 text-lg text-ink-soft">{count}</p>
        <span aria-hidden className="block pt-3 font-display text-3xl leading-none" style={{ color: readableColour(d.colour) }}>❦</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center pt-6 pb-1 text-center">
      {d.continent && <p className="text-sm font-semibold tracking-[0.3em] text-accent uppercase">{d.continent}</p>}
      <p aria-hidden className="pt-3 text-7xl leading-none">{c ? flagOf(c.code) : "🌍"}</p>
      <h2 className="pt-3 font-display text-[2.5rem] leading-tight font-semibold text-balance">{recipe.title}</h2>
      <p className="pt-1 text-lg text-ink-soft">
        {count}
        {!c && " that don't say where they're from yet"}
      </p>
      <div className="w-full max-w-sm pt-5">
        <div className="rounded-2xl border border-rule bg-white/60 p-1.5">
          <WorldMap pin={c?.code} zoom={!!c} label={c ? `Map with a pin on ${c.name}` : "World map"} />
        </div>
      </div>
    </div>
  );
}
