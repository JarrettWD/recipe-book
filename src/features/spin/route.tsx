import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { supabase } from "../../lib/supabase";
import { useMediaQuery } from "../../lib/useMediaQuery";
import { familyAverage, RatingsProvider, useRatings } from "../ratings/RatingsProvider";
import { FAVOURITES_MIN_AVERAGE, pickableChapters } from "../../lib/chapters";
import { minutes } from "../../lib/format";
import type { Chapter, RecipeRow } from "../../lib/types";
import { WheelIcon } from "../../components/WheelIcon";

/*
 * Spin for dinner: a prize wheel of recipes. Nothing is saved; it only reads the book.
 * - Dungeon recipes (and variations) are never on it, same as the book.
 * - Up to 10 slices; with more matching recipes, 10 are picked at random (Shuffle picks again).
 * - Veto: once per spin, the result can be vetoed. It leaves the wheel (for this visit) and the
 *   wheel spins again straight away; that second result can't be vetoed. "Spin again" starts afresh.
 * - Reduced motion: the wheel jumps to the winner, with no spin, ticking pointer or confetti.
 */

type Choice = Pick<RecipeRow, "id" | "title" | "chapter_id" | "prep_min" | "cook_min" | "total_min" | "dungeon_at"> & {
  chapters: Pick<Chapter, "name" | "colour"> | null;
};

const MAX_SLICES = 10;
const QUICK_MINUTES = 45;
const SPIN_MS = 5200;
/** A pause on the landed slice before the winner card pops up. */
const REVEAL_MS = 450;

/** Minutes start to finish: the total if given, else prep + cook; null when the recipe doesn't say. */
export function timeNeeded(r: Pick<RecipeRow, "prep_min" | "cook_min" | "total_min">): number | null {
  if (r.total_min && r.total_min > 0) return r.total_min;
  const sum = (r.prep_min ?? 0) + (r.cook_min ?? 0);
  return sum > 0 ? sum : null;
}

/** Slice colours from the book's own palette: terracotta, mustard, cocoa, peach, sage, cream, ember. */
const SLICES = [
  { bg: "#A4471F", fg: "#FBF6EC" },
  { bg: "#E3B04B", fg: "#2A211C" },
  { bg: "#5B4D43", fg: "#FBF6EC" },
  { bg: "#EE9A72", fg: "#2A211C" },
  { bg: "#6F8A4E", fg: "#FBF6EC" },
  { bg: "#F3EADA", fg: "#2A211C" },
  { bg: "#C2603A", fg: "#FBF6EC" },
];
/** Colour for slice i of n, so that no two neighbours match (not even the last and the first). */
function sliceColour(i: number, n: number) {
  let k = i % SLICES.length;
  if (i === n - 1 && n > 1 && k === 0) k = 1;
  return SLICES[k];
}

function shuffled<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function Component() {
  return (
    <RatingsProvider>
      <Spin />
    </RatingsProvider>
  );
}

function Spin() {
  const { status: ratingsStatus, members, ratingsFor } = useRatings();
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [all, setAll] = useState<Choice[] | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Filters (defaults: any chapter, no filters)
  const [chapterId, setChapterId] = useState("");
  const [favOnly, setFavOnly] = useState(false);
  const [quick, setQuick] = useState(false);

  const [vetoed, setVetoed] = useState<Choice[]>([]);
  const [shuffleCount, setShuffleCount] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [landed, setLanded] = useState<Choice | null>(null);
  const [winner, setWinner] = useState<Choice | null>(null);
  const [vetoUsed, setVetoUsed] = useState(false);
  const [spinAfterVeto, setSpinAfterVeto] = useState(false);
  const timers = useRef<number[]>([]);
  const wheelRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    (async () => {
      const [ch, rc] = await Promise.all([
        supabase.from("chapters").select("*").order("sort_order"),
        supabase
          .from("recipes")
          .select("id, title, chapter_id, prep_min, cook_min, total_min, dungeon_at, chapters(name, colour)")
          .is("parent_recipe_id", null)
          .is("dungeon_at", null), // never the Dungeon
      ]);
      if (ch.error || rc.error) return setError((ch.error ?? rc.error)!.message);
      setChapters((ch.data ?? []) as Chapter[]);
      setAll(((rc.data ?? []) as unknown as Choice[]).filter((r) => !r.dungeon_at));
    })();
    const t = timers.current;
    return () => t.forEach(clearTimeout);
  }, []);

  const isFavourite = useCallback(
    (r: Choice) => (familyAverage(ratingsFor(r.id), members)?.avg ?? 0) >= FAVOURITES_MIN_AVERAGE,
    [ratingsFor, members],
  );

  const pool = useMemo(() => {
    if (!all) return [];
    const out = new Set(vetoed.map((v) => v.id));
    return all.filter(
      (r) =>
        !out.has(r.id) &&
        (!chapterId || r.chapter_id === chapterId) &&
        (!favOnly || isFavourite(r)) &&
        (!quick || (timeNeeded(r) ?? Infinity) <= QUICK_MINUTES),
    );
  }, [all, vetoed, chapterId, favOnly, quick, isFavourite]);

  // Up to 10 slices, in a random order; shuffleCount picks a fresh 10.
  const slices = useMemo(
    () => shuffled(pool).slice(0, MAX_SLICES),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pool, shuffleCount],
  );

  const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));

  function spin() {
    if (spinning || slices.length === 0) return;
    const n = slices.length;
    const i = Math.floor(Math.random() * n);
    const a = 360 / n;
    // Land somewhere inside the slice (not always dead centre), with the slice's middle under the pointer.
    const target = -((i + 0.5) * a + (Math.random() - 0.5) * a * 0.6);
    const delta = (((target - rotation) % 360) + 360) % 360;
    const turns = reduceMotion ? 0 : 360 * (5 + Math.floor(Math.random() * 2));
    const chosen = slices[i];
    setWinner(null);
    setLanded(null);
    setSpinning(true);
    setRotation(rotation + turns + delta);
    later(
      () => {
        setSpinning(false);
        setLanded(chosen);
        if (!reduceMotion) navigator.vibrate?.([30, 50, 70]);
        later(() => setWinner(chosen), reduceMotion ? 0 : REVEAL_MS);
      },
      reduceMotion ? 50 : SPIN_MS,
    );
  }

  // After a veto the wheel loses that slice; spin once the smaller wheel is on screen.
  useEffect(() => {
    if (!spinAfterVeto) return;
    setSpinAfterVeto(false);
    spin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spinAfterVeto, slices]);

  function veto() {
    if (!winner) return;
    setVetoed((v) => [...v, winner]);
    setVetoUsed(true);
    setWinner(null);
    setLanded(null);
    setSpinAfterVeto(true);
  }

  function spinAgain() {
    setVetoUsed(false);
    setWinner(null);
    spin();
  }

  // The pointer flicks each time a slice boundary passes under it.
  useEffect(() => {
    if (!spinning || reduceMotion || slices.length < 2) return;
    const a = 360 / slices.length;
    let last = -1;
    let raf = 0;
    const tick = () => {
      const el = wheelRef.current;
      if (el) {
        const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
        const deg = (Math.atan2(m.b, m.a) * 180) / Math.PI;
        const under = Math.floor(((((-deg) % 360) + 360) % 360) / a);
        if (last !== -1 && under !== last) {
          pointerRef.current?.animate(
            [{ transform: "rotate(-22deg)" }, { transform: "rotate(0deg)" }],
            { duration: 140, easing: "ease-out" },
          );
        }
        last = under;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [spinning, reduceMotion, slices.length]);

  const filtersChanged = () => {
    setWinner(null);
    setLanded(null);
  };

  if (error) return <p role="alert" className="p-6 text-accent">Couldn't load the recipes: {error}</p>;
  if (!all || ratingsStatus === "loading") return <p className="p-6 text-ink-soft">Getting the wheel ready…</p>;

  const anyFilter = !!chapterId || favOnly || quick;
  const canVeto = !!winner && !vetoUsed && slices.length > 1;
  const chip = (on: boolean) =>
    `tap flex items-center gap-2 rounded-full border-2 px-4 text-base font-semibold transition-colors disabled:opacity-45 ${
      on ? "border-ink bg-ink text-paper" : "border-rule bg-paper-deep/60 text-ink hover:bg-paper-deep"
    }`;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col items-center px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
      <h2 className="flex items-center gap-2 self-start text-3xl font-semibold sm:self-center">
        <WheelIcon className="size-8 text-accent" /> Spin for dinner
      </h2>

      {all.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-ink-soft">There are no recipes in the book to spin yet.</p>
          <Link to="/import" className="btn-primary mt-4">Import a recipe</Link>
        </div>
      ) : (
        <>
          {/* Filters */}
          <div className="mt-3 flex w-full flex-wrap items-end justify-center gap-2">
            <label className="w-full sm:w-auto sm:min-w-52">
              <span className="label">Chapter</span>
              <select
                className="field"
                value={chapterId}
                disabled={spinning}
                onChange={(e) => {
                  setChapterId(e.target.value);
                  filtersChanged();
                }}
              >
                <option value="">Any chapter</option>
                {pickableChapters(chapters).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={chip(favOnly)}
              aria-pressed={favOnly}
              disabled={spinning || ratingsStatus !== "ready"}
              title={ratingsStatus !== "ready" ? "Family ratings couldn't be loaded" : undefined}
              onClick={() => {
                setFavOnly((v) => !v);
                filtersChanged();
              }}
            >
              <span aria-hidden>★</span> Only family favourites (4+ stars)
            </button>
            <button
              type="button"
              className={chip(quick)}
              aria-pressed={quick}
              disabled={spinning}
              onClick={() => {
                setQuick((v) => !v);
                filtersChanged();
              }}
            >
              <span aria-hidden>⏱</span> Under {QUICK_MINUTES} minutes
            </button>
          </div>

          {/* What's on the wheel */}
          <p className="mt-2 flex min-h-11 flex-wrap items-center justify-center gap-x-3 text-center text-ink-soft" aria-live="polite">
            {pool.length === 0 ? (
              <>
                <span>No recipes match{vetoed.length ? " (after vetoes)" : ""}.</span>
                {anyFilter && (
                  <button type="button" className="tap font-semibold text-accent underline" onClick={() => {
                    setChapterId(""); setFavOnly(false); setQuick(false); filtersChanged();
                  }}>
                    Clear filters
                  </button>
                )}
              </>
            ) : pool.length > MAX_SLICES ? (
              <>
                <span>{pool.length} recipes match · {MAX_SLICES} picked at random</span>
                <button type="button" className="tap font-semibold text-accent underline" disabled={spinning}
                  onClick={() => { setShuffleCount((s) => s + 1); filtersChanged(); }}>
                  Shuffle
                </button>
              </>
            ) : (
              <span>{pool.length === 1 ? "1 recipe" : `${pool.length} recipes`} on the wheel</span>
            )}
          </p>

          {/* The wheel */}
          <div className="relative mt-1 aspect-square w-[min(100%,calc(100svh-22rem),34rem)] min-w-64">
            <div
              ref={wheelRef}
              className="size-full"
              style={{
                transform: `rotate(${rotation}deg)`,
                transition: spinning && !reduceMotion ? `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.72, 0.08, 1)` : "none",
              }}
            >
              <Wheel slices={slices} landedId={landed?.id ?? null} />
            </div>
            {/* Pointer at the top */}
            <svg
              ref={pointerRef}
              aria-hidden
              viewBox="0 0 40 48"
              className="pointer-events-none absolute -top-3 left-1/2 w-[9%] min-w-7 -translate-x-1/2 drop-shadow"
              style={{ transformOrigin: "50% 20%" }}
            >
              <path d="M4 4h32L20 44Z" fill="#2A211C" stroke="#FBF6EC" strokeWidth="3" strokeLinejoin="round" />
            </svg>
            {/* Middle button */}
            <button
              type="button"
              onClick={winner ? spinAgain : spin}
              disabled={spinning || slices.length === 0}
              aria-label="Spin the wheel"
              className="absolute top-1/2 left-1/2 grid size-[21%] min-h-14 min-w-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-4 border-ink bg-paper font-display text-lg font-bold text-accent shadow-lg transition-transform active:scale-95 disabled:text-ink-soft sm:text-2xl"
            >
              {spinning ? "…" : "Spin"}
            </button>
          </div>

          <button
            type="button"
            className="btn-cook mt-5 h-16 w-full max-w-md text-xl"
            onClick={winner ? spinAgain : spin}
            disabled={spinning || slices.length === 0}
          >
            <WheelIcon className={`size-7 ${spinning && !reduceMotion ? "animate-spin" : ""}`} />
            {spinning ? "Spinning…" : landed ? "Spin again" : "Spin!"}
          </button>

          {vetoed.length > 0 && (
            <p className="mt-3 flex flex-wrap items-center justify-center gap-x-3 text-center text-ink-soft">
              <span>Vetoed: {vetoed.map((v) => v.title).join(", ")}</span>
              <button type="button" className="tap font-semibold text-accent underline" disabled={spinning}
                onClick={() => { setVetoed([]); filtersChanged(); }}>
                Put back
              </button>
            </p>
          )}

          <p className="sr-only" aria-live="assertive">
            {spinning ? "Spinning…" : winner ? `The wheel picked ${winner.title}!` : ""}
          </p>
        </>
      )}

      {winner && (
        <WinnerCard
          winner={winner}
          canVeto={canVeto}
          vetoUsed={vetoUsed}
          celebrate={!reduceMotion}
          onVeto={veto}
          onSpinAgain={spinAgain}
          onClose={() => setWinner(null)}
        />
      )}
    </div>
  );
}

/** The wheel itself: coloured slices with the recipe names reading out from the middle. */
function Wheel({ slices, landedId }: { slices: Choice[]; landedId: string | null }) {
  const R = 190;
  const n = slices.length;
  const a = n ? 360 / n : 360;
  const at = (r: number, deg: number) => {
    const t = (deg * Math.PI) / 180;
    return `${(r * Math.sin(t)).toFixed(2)} ${(-r * Math.cos(t)).toFixed(2)}`;
  };
  // Names run from the rim to just outside the middle button, on up to two lines.
  const fontSize = n <= 6 ? 15 : 14;
  const lineChars = n <= 6 ? 13 : 14;

  return (
    <svg viewBox="-200 -200 400 400" className="size-full drop-shadow-xl" role="img"
      aria-label={n ? `Wheel with ${n} recipes: ${slices.map((s) => s.title).join(", ")}` : "Empty wheel"}>
      <circle r={R + 8} fill="#2A211C" />
      {n === 0 && <circle r={R} fill="#F3EADA" />}
      {slices.map((s, i) => {
        const c = sliceColour(i, n);
        const start = i * a;
        const mid = start + a / 2;
        const flip = mid > 180; // left half: turn the text so it isn't upside down
        return (
          <g key={s.id}>
            {n === 1 ? (
              <circle r={R} fill={c.bg} />
            ) : (
              <path d={`M0 0 L${at(R, start)} A${R} ${R} 0 ${a > 180 ? 1 : 0} 1 ${at(R, start + a)} Z`} fill={c.bg} stroke="#2A211C" strokeWidth="1.5" />
            )}
            {landedId === s.id && (
              <path d={n === 1 ? `M0 ${-R}A${R} ${R} 0 1 1 0 ${R}A${R} ${R} 0 1 1 0 ${-R}Z` : `M0 0 L${at(R, start)} A${R} ${R} 0 ${a > 180 ? 1 : 0} 1 ${at(R, start + a)} Z`}
                fill="#FFFFFF" className="wheel-glow" />
            )}
            <g transform={`rotate(${flip ? mid + 90 : mid - 90})`}>
              {(() => {
                const lines = wrapTitle(s.title, lineChars);
                return (
                  <text
                    textAnchor={flip ? "start" : "end"}
                    dominantBaseline="central"
                    fill={c.fg}
                    fontSize={fontSize}
                    fontWeight={700}
                    fontFamily="Inter Variable, system-ui, sans-serif"
                  >
                    {lines.map((line, k) => (
                      <tspan key={k} x={flip ? -(R - 14) : R - 14}
                        y={(k - (lines.length - 1) / 2) * fontSize * 1.1}>
                        {line}
                      </tspan>
                    ))}
                  </text>
                );
              })()}
            </g>
          </g>
        );
      })}
      {/* Pegs round the rim */}
      {n > 1 && slices.map((s, i) => {
        const t = (i * a * Math.PI) / 180;
        return <circle key={`peg-${s.id}`} cx={(R + 1) * Math.sin(t)} cy={-(R + 1) * Math.cos(t)} r="4" fill="#FBF6EC" stroke="#2A211C" strokeWidth="1.5" />;
      })}
    </svg>
  );
}

/** Splits a name into at most two lines of about `max` letters, breaking between words. */
function wrapTitle(title: string, max: number): string[] {
  const cut = (s: string) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
  const words = title.replace(/\s+-\s+/g, " – ").split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (!line) line = w;
    else if (`${line} ${w}`.length <= max) line += ` ${w}`;
    else {
      lines.push(line);
      line = w;
      if (lines.length === 2) break;
    }
  }
  if (lines.length < 2 && line) lines.push(line);
  else if (lines.length === 2 && words.join(" ").length > lines.join(" ").length) lines[1] = `${lines[1]} …`;
  return lines.slice(0, 2).map((l, i) => (i === 1 && l.endsWith(" …") ? cut(l.slice(0, -2)).replace(/…?$/, "…") : cut(l)));
}

const CONFETTI =Array.from({ length: 44 }, (_, i) => ({
  x: Math.round(Math.cos((i / 44) * Math.PI * 2) * (90 + ((i * 37) % 120))),
  y: Math.round(Math.sin((i / 44) * Math.PI * 2) * (70 + ((i * 53) % 110)) + 80),
  r: (i * 73) % 540,
  colour: SLICES[i % SLICES.length].bg === "#F3EADA" ? "#E3B04B" : SLICES[i % SLICES.length].bg,
  delay: (i % 6) * 30,
  round: i % 3 === 0,
}));

function WinnerCard(props: {
  winner: Choice;
  canVeto: boolean;
  vetoUsed: boolean;
  celebrate: boolean;
  onVeto: () => void;
  onSpinAgain: () => void;
  onClose: () => void;
}) {
  const { winner, canVeto, vetoUsed, celebrate, onVeto, onSpinAgain, onClose } = props;
  const openRef = useRef<HTMLAnchorElement>(null);
  const time = timeNeeded(winner);

  useEffect(() => {
    openRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/45 p-4" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="winner-title"
        className={`relative w-full max-w-md rounded-3xl border-4 border-accent bg-paper p-6 text-center shadow-2xl ${celebrate ? "pop-in" : ""}`}
      >
        {celebrate && (
          <div aria-hidden className="pointer-events-none absolute top-6 left-1/2">
            {CONFETTI.map((c, i) => (
              <span
                key={i}
                className={`confetti absolute block ${c.round ? "size-2.5 rounded-full" : "h-3.5 w-2 rounded-sm"}`}
                style={{ background: c.colour, "--x": `${c.x}px`, "--y": `${c.y}px`, "--r": `${c.r}deg`, animationDelay: `${c.delay}ms` } as React.CSSProperties}
              />
            ))}
          </div>
        )}
        <button type="button" onClick={onClose} aria-label="Close" className="tap absolute top-2 right-2 grid place-items-center rounded-full text-2xl text-ink-soft hover:bg-paper-deep">
          ×
        </button>
        <p className="text-lg font-semibold text-ink-soft">🎉 Tonight's dinner is…</p>
        <h3 id="winner-title" className="mt-2 font-display text-4xl leading-tight font-semibold text-balance text-ink sm:text-5xl">
          {winner.title}
        </h3>
        <p className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-ink-soft">
          {winner.chapters && (
            <span className="inline-flex items-center gap-2">
              <span aria-hidden className="size-3 rounded-full" style={{ background: winner.chapters.colour }} />
              {winner.chapters.name}
            </span>
          )}
          {time && <span>⏱ {minutes(time)}</span>}
        </p>
        <div className="mt-6 grid gap-2">
          <Link ref={openRef} to={`/book/${winner.id}`} className="btn-primary h-14 text-xl">
            Open recipe
          </Link>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost h-14 text-lg" onClick={onSpinAgain}>
              Spin again
            </button>
            <button
              type="button"
              className="btn h-14 border-2 border-dashed border-[#4A3F5C]/60 text-lg text-[#4A3F5C] hover:bg-[#4A3F5C]/10"
              onClick={onVeto}
              disabled={!canVeto}
            >
              {vetoUsed ? "Veto used" : "Veto"}
            </button>
          </div>
          {canVeto && <p className="text-sm text-ink-soft">One veto per spin: it takes this off the wheel and spins again.</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
