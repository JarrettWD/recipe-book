import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { ingredientLine, minutes } from "../../lib/format";
import type { RecipeRow } from "../../lib/types";
import { useWakeLock } from "./useWakeLock";

const WAKE_TEXT = {
  on: "Screen will stay on",
  off: "Screen may turn off",
  unsupported: "This browser can't keep the screen on",
  "needs-https": "Keep-awake needs the app's secure (https) address",
} as const;

export function Component() {
  const { id } = useParams();
  const [recipe, setRecipe] = useState<RecipeRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const wake = useWakeLock();

  useEffect(() => {
    supabase
      .from("recipes")
      .select("*")
      .eq("id", id!)
      .single()
      .then(({ data, error }) => (error ? setError(error.message) : setRecipe(data as RecipeRow)));
  }, [id]);

  const toggle = (i: number) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <div className="h-dvh overflow-y-auto bg-paper">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-rule bg-paper/95 px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur">
        <Link to={id ? `/book/${id}` : "/book"} className="btn-ghost text-lg">
          ← Back to book
        </Link>
        <span
          className={`ml-auto flex items-center gap-2 text-sm ${wake === "on" ? "text-ink" : "text-accent"}`}
          role="status"
        >
          <span aria-hidden className={`size-2.5 rounded-full ${wake === "on" ? "bg-green-600" : "bg-accent"}`} />
          {WAKE_TEXT[wake]}
        </span>
      </header>

      {error && <p role="alert" className="p-6 text-xl text-accent">Couldn't open this recipe: {error}</p>}
      {!recipe && !error && <p className="p-6 text-xl text-ink-soft">Loading…</p>}

      {recipe && (
        <main className="mx-auto max-w-3xl px-5 pt-6 pb-24 text-[1.375rem] leading-relaxed sm:px-8 sm:text-[1.5rem]">
          <p className="text-base font-semibold uppercase tracking-[0.18em] text-cook">Cooking</p>
          <h1 className="mt-1 text-[2.25rem] leading-tight font-semibold sm:text-5xl">{recipe.title}</h1>
          <p className="mt-2 text-lg text-ink-soft">
            Serves {recipe.servings ?? "—"} · Prep {minutes(recipe.prep_min)} · Cook {minutes(recipe.cook_min)}
          </p>

          <section className="mt-8">
            <h2 className="border-b-2 border-cook pb-1 text-3xl font-semibold">Ingredients</h2>
            <p className="mt-2 text-base text-ink-soft">Tap each one as you get it out.</p>
            <ul className="mt-2">
              {recipe.ingredients.map((ing, i) => {
                const { amount, item, prep } = ingredientLine(ing);
                const done = checked.has(i);
                return (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => toggle(i)}
                      aria-pressed={done}
                      className={`flex min-h-14 w-full items-center gap-4 border-b border-rule py-3 text-left ${done ? "text-ink-soft line-through" : ""}`}
                    >
                      <span
                        aria-hidden
                        className={`grid size-8 shrink-0 place-items-center rounded-md border-2 ${done ? "border-cook bg-cook text-paper" : "border-rule"}`}
                      >
                        {done ? "✓" : ""}
                      </span>
                      <span>
                        {amount && <strong className="text-cook">{amount} </strong>}
                        {item}
                        {prep && <span className="text-ink-soft">, {prep}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="mt-10">
            <h2 className="border-b-2 border-cook pb-1 text-3xl font-semibold">Method</h2>
            <ol className="mt-4 space-y-8">
              {recipe.steps.map((s) => (
                <li key={s.n} className="flex gap-4">
                  <span className="grid size-12 shrink-0 place-items-center rounded-full bg-cook font-display text-2xl font-semibold text-paper">
                    {s.n}
                  </span>
                  <div className="pt-1.5">
                    <p>{s.text}</p>
                    {s.timer_sec ? (
                      <p className="mt-2 inline-block rounded-lg bg-paper-deep px-3 py-1 text-lg text-ink-soft">
                        ⏱ {minutes(Math.round(s.timer_sec / 60))}
                      </p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <Link to={`/book/${recipe.id}`} className="btn-cook mt-12 w-full text-xl">
            Done cooking
          </Link>
        </main>
      )}
    </div>
  );
}
