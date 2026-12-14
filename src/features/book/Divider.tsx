import type { BookRecipe } from "../../lib/types";
import { WorldMap } from "../passport/WorldMap";
import { countryByCode, flagOf } from "../passport/countries";

/*
 * Cuisine view: the page that opens each country's section (flag, a small map with a pin, how many
 * recipes), and the list of what's in it. "Around the world" holds recipes that don't say where
 * they're from yet.
 */

export function DividerHero({ recipe }: { recipe: BookRecipe }) {
  const d = recipe.divider!;
  const c = countryByCode(d.country);
  const n = d.titles.length;
  return (
    <div className="flex flex-col items-center pt-6 text-center">
      {d.continent && <p className="text-sm font-semibold tracking-[0.3em] text-accent uppercase">{d.continent}</p>}
      <p aria-hidden className="mt-3 text-7xl leading-none">{c ? flagOf(c.code) : "🌍"}</p>
      <h2 className="mt-3 font-display text-[2.5rem] leading-tight font-semibold text-balance">{recipe.title}</h2>
      <p className="mt-1 text-lg text-ink-soft">
        {n} {n === 1 ? "recipe" : "recipes"}
        {!c && " that don't say where they're from yet"}
      </p>
      <div className="mt-5 w-full max-w-sm rounded-2xl border border-rule bg-white/60 p-1.5">
        <WorldMap pin={c?.code} zoom={!!c} label={c ? `Map with a pin on ${c.name}` : "World map"} />
      </div>
    </div>
  );
}

export function DividerList({ recipe }: { recipe: BookRecipe }) {
  const d = recipe.divider!;
  return (
    <div className="pt-8">
      <h3 className="border-b-2 border-accent pb-1 text-center font-display text-2xl font-semibold">In this section</h3>
      <ol className="mt-3">
        {d.titles.map((t, i) => (
          <li key={i} className="flex gap-3 border-b border-dotted border-rule py-2 text-lg">
            <span className="w-6 shrink-0 text-right font-semibold text-accent">{i + 1}</span>
            <span>{t}</span>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-center text-ink-soft italic">Turn the page to start →</p>
    </div>
  );
}

/** Phones: the whole divider on one page. */
export function DividerPage({ recipe }: { recipe: BookRecipe }) {
  return (
    <article className="recipe-page flex min-h-full flex-col bg-paper px-5 pt-6 pb-8 sm:px-8">
      <DividerHero recipe={recipe} />
      <DividerList recipe={recipe} />
    </article>
  );
}
