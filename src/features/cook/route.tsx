import { useEffect, useRef, useState } from "react";
import { RatingsProvider } from "../ratings/RatingsProvider";
import { AllergyWarning } from "../tastes/TasteBits";
import { AskMooseButton } from "../moose/AskMoose";
import { WeMadeItButton } from "../passport/Origin";
import { CustomTimerButton, HeadsUpToggle, PushOffer, PushStatus, StepTimerButtons, TimerAlerts, TimerBar } from "./CookTimers";
import { startPushSync } from "./push";
import { useNow, useTimers } from "./timers";
import { Link, useParams, useSearchParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { minutes } from "../../lib/format";
import { ItemText, MeasureBar, OriginalBubble, StepsNote } from "../measure/MeasureBar";
import { keepScaleOnlyFor, useMeasured } from "../measure/store";
import { frac } from "../measure/units";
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
  const timers = useTimers();
  const now = useNow(timers.some((t) => t.pausedLeft == null));
  const [highlight, setHighlight] = useState<number | null>(null);
  // Long-press an ingredient to see what the recipe says (a tap ticks it off).
  const [reveal, setReveal] = useState<number | null>(null);
  const press = useRef<{ timer?: number; long: boolean }>({ long: false });
  const measured = useMeasured(recipe ?? { id: "", servings: null, ingredients: [] });
  useEffect(() => {
    if (recipe) keepScaleOnlyFor(recipe.id);
  }, [recipe]);
  useEffect(() => {
    if (reveal == null) return;
    const t = window.setTimeout(() => setReveal(null), 3500);
    return () => window.clearTimeout(t);
  }, [reveal]);
  const longPress = (i: number) => ({
    onPointerDown: () => {
      press.current.long = false;
      window.clearTimeout(press.current.timer);
      press.current.timer = window.setTimeout(() => {
        press.current.long = true;
        setReveal(i);
      }, 450);
    },
    onPointerUp: () => window.clearTimeout(press.current.timer),
    onPointerLeave: () => window.clearTimeout(press.current.timer),
    onPointerCancel: () => window.clearTimeout(press.current.timer),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  function goToStep(n: number) {
    setHighlight(n);
    document.getElementById(`step-${n}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => setHighlight((h) => (h === n ? null : h)), 4000);
  }

  useEffect(() => {
    supabase
      .from("recipes")
      .select("*")
      .eq("id", id!)
      .single()
      .then(({ data, error }) => (error ? setError(error.message) : setRecipe(data as RecipeRow)));
  }, [id]);

  useEffect(() => startPushSync(), []);

  // Opened from a timer notification: /cook/<id>?step=7 jumps to that step.
  const [params, setParams] = useSearchParams();
  const wantStep = Number(params.get("step")) || null;
  useEffect(() => {
    if (!recipe || !wantStep) return;
    // Not cancelled on cleanup: clearing ?step below re-runs this effect straight away.
    window.setTimeout(() => goToStep(wantStep), 300);
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipe, wantStep]);

  const toggle = (i: number) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <div className="h-dvh overflow-y-auto bg-paper">
      <div data-sheet-below className="sticky top-0 z-10">
        <header className="relative z-20 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule bg-paper/95 px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur">
          <Link to={id ? `/book/${id}` : "/book"} className="btn-ghost text-lg">
            ← Back to book
          </Link>
          {recipe && <CustomTimerButton recipeId={recipe.id} recipeTitle={recipe.title} />}
          {recipe && <AskMooseButton key={recipe.id} recipeId={recipe.id} recipeTitle={recipe.title} variant="header" />}
          <span
            className={`ml-auto flex items-center gap-2 text-sm ${wake === "on" ? "text-ink" : "text-accent"}`}
            role="status"
          >
            <span aria-hidden className={`size-2.5 rounded-full ${wake === "on" ? "bg-green-600" : "bg-accent"}`} />
            {WAKE_TEXT[wake]}
          </span>
        </header>
        <TimerBar timers={timers} now={now} recipeId={id ?? ""} />
      </div>
      <PushOffer />
      {recipe && (
        <RatingsProvider>
          <div className="mx-auto max-w-3xl px-4 pt-4 empty:hidden">
            <AllergyWarning recipe={recipe} />
          </div>
        </RatingsProvider>
      )}
      {recipe && <TimerAlerts timers={timers} now={now} steps={recipe.steps} recipeId={recipe.id} onNextStep={goToStep} />}

      {error && <p role="alert" className="p-6 text-xl text-accent">Couldn't open this recipe: {error}</p>}
      {!recipe && !error && <p className="p-6 text-xl text-ink-soft">Loading…</p>}

      {recipe && (
        <main className="mx-auto max-w-3xl px-5 pt-6 pb-24 text-[1.375rem] leading-relaxed sm:px-8 sm:text-[1.5rem]">
          <p className="text-base font-semibold uppercase tracking-[0.18em] text-cook">Cooking</p>
          <h1 className="mt-1 text-[2.25rem] leading-tight font-semibold sm:text-5xl">{recipe.title}</h1>
          <p className="mt-2 text-lg text-ink-soft">
            Serves {measured.servings ? frac(Math.round(measured.servings * 2) / 2) : "—"} · Prep {minutes(recipe.prep_min)} · Cook {minutes(recipe.cook_min)}
          </p>
          <div className="mt-4">
            <MeasureBar recipe={recipe} big />
          </div>

          <section className="mt-8">
            <h2 className="border-b-2 border-cook pb-1 text-3xl font-semibold">Ingredients</h2>
            <p className="mt-2 text-base text-ink-soft">
              Tap each one as you get it out.{measured.scaled || measured.units !== "written" ? " Press and hold to see what the recipe says." : ""}
            </p>
            <ul className="mt-2">
              {recipe.ingredients.map((_, i) => {
                const m = measured.line(i);
                const done = checked.has(i);
                return (
                  <li key={i}>
                    <button
                      type="button"
                      {...longPress(i)}
                      onClick={() => {
                        if (press.current.long) {
                          press.current.long = false; // that was a long-press: just show the original
                          return;
                        }
                        toggle(i);
                      }}
                      aria-pressed={done}
                      aria-description={m.changed ? `Recipe says ${m.original}` : undefined}
                      className={`flex min-h-14 w-full items-center gap-4 border-b border-rule py-3 text-left ${done ? "text-ink-soft line-through" : ""}`}
                    >
                      <span
                        aria-hidden
                        className={`grid size-8 shrink-0 place-items-center rounded-md border-2 ${done ? "border-cook bg-cook text-paper" : "border-rule"}`}
                      >
                        {done ? "✓" : ""}
                      </span>
                      <span className="relative">
                        {m.amount && <strong className={`text-cook ${m.changed ? "underline decoration-dotted decoration-cook/40 underline-offset-4" : ""}`}>{m.amount}</strong>}
                        {m.amount && " "}
                        <ItemText m={m} />
                        {reveal === i && m.changed && <OriginalBubble text={m.original} />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="mt-10">
            <h2 className="border-b-2 border-cook pb-1 text-3xl font-semibold">Method</h2>
            <p className="mt-2 text-base text-ink-soft">Tap ⏱ on a step to start its timer. Several can run at once.</p>
            <div className="mt-2 empty:hidden">
              <StepsNote recipe={recipe} />
            </div>
            <HeadsUpToggle />
            <PushStatus />
            <ol className="mt-4 space-y-8">
              {recipe.steps.map((s) => (
                <li
                  key={s.n}
                  id={`step-${s.n}`}
                  className={`-mx-3 flex scroll-mt-48 gap-4 rounded-2xl px-3 py-2 transition-colors duration-700 ${highlight === s.n ? "bg-cook/15" : ""}`}
                >
                  <span className="grid size-12 shrink-0 place-items-center rounded-full bg-cook font-display text-2xl font-semibold text-paper">
                    {s.n}
                  </span>
                  <div className="pt-1.5">
                    <p>{measured.text(s.text)}</p>
                    <StepTimerButtons step={s} recipeId={recipe.id} recipeTitle={recipe.title} timers={timers} now={now} />
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <WeMadeItButton recipe={recipe} className="mt-12 w-full text-xl" />
          <Link to={`/book/${recipe.id}`} className="btn-cook mt-4 w-full text-xl">
            Done cooking
          </Link>
        </main>
      )}
    </div>
  );
}
