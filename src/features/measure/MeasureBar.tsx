import { useEffect, useRef, useState } from "react";
import { setFactor, setUnits, useMeasured } from "./store";
import { frac, type Measured, type Units } from "./units";
import type { Ingredient } from "../../lib/types";

interface Recipe {
  id: string;
  servings: number | null;
  ingredients: Ingredient[];
}

const SEG = "tap flex items-center justify-center rounded-lg px-3 text-base font-semibold whitespace-nowrap transition-colors";
const on = "bg-ink text-paper";
const off = "text-ink hover:bg-paper-deep";

/** − Serves 4 +, quick ½× 1× 2×, and Metric | Imperial | As written. Display only. */
export function MeasureBar({ recipe, big = false }: { recipe: Recipe; big?: boolean }) {
  const m = useMeasured(recipe);
  const base = recipe.servings;
  const size = big ? "min-h-14 min-w-14 text-xl" : "";

  function step(dir: 1 | -1) {
    if (base && m.servings) {
      const next = dir > 0 ? Math.floor(m.servings + 1e-6) + 1 : Math.max(1, Math.ceil(m.servings - 1e-6) - 1);
      setFactor(recipe.id, next / base);
    } else {
      setFactor(recipe.id, Math.max(0.5, m.factor + dir * 0.5));
    }
  }
  const label = base && m.servings ? `Serves ${frac(Math.round(m.servings * 2) / 2)}` : `Makes ×${frac(m.factor)}`;
  const atMin = base && m.servings ? m.servings <= 1 : m.factor <= 0.5;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center rounded-xl border border-rule bg-paper-deep/50 p-1" role="group" aria-label="Servings">
        <button type="button" className={`${SEG} ${off} ${size} text-2xl`} onClick={() => step(-1)} disabled={atMin} aria-label="Fewer servings">
          −
        </button>
        <span className={`min-w-24 px-1 text-center font-display font-semibold ${big ? "text-xl" : "text-lg"} ${m.scaled ? "text-accent" : ""}`} aria-live="polite">
          {label}
        </span>
        <button type="button" className={`${SEG} ${off} ${size} text-2xl`} onClick={() => step(1)} disabled={m.factor >= 20} aria-label="More servings">
          +
        </button>
      </div>
      <div className="flex rounded-xl border border-rule bg-paper-deep/50 p-1" role="group" aria-label="Quick scale">
        {[
          [0.5, "½×"],
          [1, "1×"],
          [2, "2×"],
        ].map(([f, text]) => (
          <button key={text} type="button" aria-pressed={Math.abs(m.factor - (f as number)) < 0.001}
            onClick={() => setFactor(recipe.id, f as number)}
            className={`${SEG} ${size} ${Math.abs(m.factor - (f as number)) < 0.001 ? on : off}`}>
            {text}
          </button>
        ))}
      </div>
      <UnitsSwitch value={m.units} big={big} />
    </div>
  );
}

export function UnitsSwitch({ value, big }: { value: Units; big?: boolean }) {
  const opts: [Units, string][] = [["metric", "Metric"], ["imperial", "Imperial"], ["written", "As written"]];
  return (
    <div role="radiogroup" aria-label="Units" className="flex rounded-xl border border-rule bg-paper-deep/50 p-1">
      {opts.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => setUnits(v)}
          className={`${SEG} ${big ? "min-h-14 text-lg" : ""} ${value === v ? on : off}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Under the Method heading while scaled. */
export function StepsNote({ recipe }: { recipe: Recipe }) {
  const m = useMeasured(recipe);
  if (!m.scaled) return null;
  return (
    <p className="text-base text-ink-soft italic">
      Amounts in steps are for the original {recipe.servings ? `${recipe.servings} ${recipe.servings === 1 ? "serving" : "servings"}` : "recipe"}.
    </p>
  );
}

/** "was ½ cup": a little bubble that floats (so it never moves the page), gone after a few seconds. */
export function OriginalBubble({ text }: { text: string }) {
  return (
    <span role="status" className="pointer-events-none absolute top-full left-0 z-30 mt-1 rounded-lg bg-ink px-2.5 py-1 text-sm font-semibold whitespace-nowrap text-paper shadow-lg">
      Recipe says: {text || "no amount"}
    </span>
  );
}

/** A scaled/converted amount: tap (or long-press) to see what the recipe says. */
export function Amount({ m, className = "" }: { m: Measured; className?: string }) {
  const [show, setShow] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (!m.changed) return <span className={className}>{m.amount}</span>;
  const reveal = () => {
    setShow((s) => !s);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShow(false), 3500);
  };
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        reveal();
      }}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={`${m.amount}. Recipe says ${m.original}`}
      className={`relative -my-2 py-2 text-left underline decoration-current/40 decoration-dotted underline-offset-4 ${className}`}
    >
      {m.amount}
      {show && <OriginalBubble text={m.original} />}
    </button>
  );
}

/** The ingredient words, plus a hint like "(or 2 small)". */
export function ItemText({ m }: { m: Measured }) {
  return (
    <>
      {m.item}
      {m.prep && <span className="text-ink-soft">, {m.prep}</span>}
      {m.hint && <span className="text-ink-soft"> ({m.hint})</span>}
    </>
  );
}
