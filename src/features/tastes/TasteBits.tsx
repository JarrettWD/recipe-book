import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router";
import { useRatings } from "../ratings/RatingsProvider";
import { allergyNote, cantCheck, reasonText, tasteText, verdictFor, type RecipeForTaste, type Verdict } from "./match";

/*
 * "Who'll like this?" and the allergy warning, from the family's taste profiles.
 *
 * Like the ratings card, neither may change height when tapped (tablet pages are measured once), so the
 * reason line always takes three lines, filled or not. Every tappable thing is a real <button> or <a>
 * whose contents ignore pointer events, so page-flip lets the tap through.
 */

const FACE: Record<Verdict["face"], { emoji: string; label: string; ring: string }> = {
  happy: { emoji: "😋", label: "will like it", ring: "border-[#2F7D4F]/50 bg-[#E3F2E7]" },
  neutral: { emoji: "🙂", label: "nothing to flag", ring: "border-rule bg-paper" },
  headsUp: { emoji: "😬", label: "heads up", ring: "border-[#C2410C]/50 bg-[#FFF1E6]" },
};

export function useVerdicts(recipe: RecipeForTaste): Verdict[] {
  const { family, tastes, canSeeTastes } = useRatings();
  return useMemo(() => {
    if (!canSeeTastes) return [];
    const text = tasteText(recipe);
    return family.map((m) => verdictFor(m, tastes[m.id], text));
  }, [recipe, family, tastes, canSeeTastes]);
}

/** `compact`: no heading or border, and the reason only appears once a face is tapped (for the meal plan,
 *  which isn't a measured book page). */
export function WhoLikes({ recipe, compact = false }: { recipe: RecipeForTaste; compact?: boolean }) {
  const verdicts = useVerdicts(recipe);
  const [picked, setPicked] = useState<string | null>(null);
  const headingId = useId();
  if (verdicts.length === 0) return null;
  const shown = verdicts.find((v) => v.member.id === picked);

  return (
    <div className={compact ? "" : "border-t border-rule/70 pt-2"} role="group" aria-labelledby={headingId} aria-label={compact ? "Who'll like this?" : undefined}>
      <div className={compact ? "sr-only" : "flex h-12 items-center justify-between gap-2"}>
        <h4 id={headingId} className="font-display text-lg font-semibold">Who'll like this?</h4>
        {!compact && <Link to="/tastes" draggable={false} className="btn-primary h-12 shrink-0 rounded-full px-4 text-base whitespace-nowrap">
          <span className="pointer-events-none"><span aria-hidden>😋</span> Our tastes</span>
        </Link>}
      </div>
      <div className={`flex flex-wrap gap-2 ${compact ? "pt-1" : "pt-0.5"}`}>
        {verdicts.map((v) => {
          const f = FACE[v.face];
          const on = picked === v.member.id;
          return (
            <button
              key={v.member.id}
              type="button"
              aria-pressed={on}
              aria-label={`${v.member.display_name}: ${f.label}. Tap for why.`}
              onClick={() => setPicked(on ? null : v.member.id)}
              className={`tap inline-flex items-center gap-1.5 rounded-full border-2 pr-3.5 pl-2 text-base font-semibold ${f.ring} ${on ? "ring-2 ring-ink" : ""}`}
            >
              <span aria-hidden className="pointer-events-none text-2xl leading-none">{f.emoji}</span>
              <span className="pointer-events-none">{v.member.display_name}</span>
            </button>
          );
        })}
      </div>
      {compact ? (
        <p className="pt-1.5 text-base leading-snug text-ink-soft empty:hidden" aria-live="polite">{shown ? reasonText(shown) : ""}</p>
      ) : (
        <p className="line-clamp-3 h-[4.5rem] pt-1.5 text-base leading-snug text-ink-soft" aria-live="polite">
          {shown ? reasonText(shown) : "Tap a face to see why."}
        </p>
      )}
    </div>
  );
}

/**
 * What the allergy check could NOT do, so it's never silent: "Allergy check unavailable" when the taste
 * profiles didn't load, and "We can't auto-check [X]" for an allergy we have no list for. Nothing when
 * all is well (or for viewers, who can't see taste profiles).
 */
export function AllergyGaps({ className = "" }: { className?: string }) {
  const { family, tastes, tastesStatus } = useRatings();
  // On a slow connection, say it's still checking rather than showing nothing.
  const [slow, setSlow] = useState(false);
  const loading = tastesStatus === "loading";
  useEffect(() => {
    if (!loading) return setSlow(false);
    const t = window.setTimeout(() => setSlow(true), 1500);
    return () => window.clearTimeout(t);
  }, [loading]);

  if (tastesStatus === "hidden") return null;
  const box = `rounded-xl border-2 border-[#B45309] bg-[#FEF3C7] p-3 text-base text-[#6B3206] ${className}`;
  if (loading) return slow ? <p role="status" className={box}>Checking for allergies…</p> : null;
  if (tastesStatus === "failed") {
    return (
      <div role="alert" className={box}>
        <p className="text-lg font-bold"><span aria-hidden>⚠</span> Allergy check unavailable</p>
        <p>Couldn't load the family's allergies. Check the ingredients yourself. (It keeps trying.)</p>
      </div>
    );
  }
  const gaps = family.flatMap((m) => cantCheck(tastes[m.id]).map((what) => ({ who: m, what })));
  if (!gaps.length) return null;
  return (
    <ul className={`${box} space-y-0.5`}>
      {gaps.map(({ who, what }) => (
        <li key={`${who.id}-${what}`} className="break-words">
          <span aria-hidden>⚠</span> We can't auto-check <strong>{what}</strong> ({who.display_name}'s allergy) — check ingredients yourself.
        </li>
      ))}
    </ul>
  );
}

/** Red warning when anyone's allergy turns up in the recipe, plus anything that couldn't be checked. */
export function AllergyWarning({ recipe, className = "" }: { recipe: RecipeForTaste; className?: string }) {
  return (
    <>
      <AllergyHits recipe={recipe} className={className} />
      <AllergyGaps className={className || "not-first:mt-3"} />
    </>
  );
}

function AllergyHits({ recipe, className }: { recipe: RecipeForTaste; className: string }) {
  const verdicts = useVerdicts(recipe).filter((v) => v.hits.allergies.length);
  if (verdicts.length === 0) return null;
  return (
    <div role="alert" className={`rounded-xl border-2 border-[#B42318] bg-[#FEE4E2] p-3 text-[#7A1A12] ${className}`}>
      <p className="flex items-center gap-2 text-lg font-bold">
        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-[#B42318] text-base text-white">!</span>
        Allergy warning
      </p>
      <ul className="mt-1 space-y-0.5 pl-9 text-base">
        {verdicts.map((v) => (
          <li key={v.member.id}>
            <strong>{v.member.display_name}</strong>:{" "}
            {v.hits.allergies.map((a) => `${a.toLowerCase()}${allergyNote(a, v.allergyIn[a])}`).join("; ")}
          </li>
        ))}
      </ul>
      <p className="mt-1 pl-9 text-sm">Check packaged ingredients' labels too.</p>
    </div>
  );
}
