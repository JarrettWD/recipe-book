import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router";
import { changeDish, planMeal } from "../plan/api";
import { dayLabel, fromIso, mondayOf } from "../plan/week";
import { supabase } from "../../lib/supabase";
import { useMediaQuery } from "../../lib/useMediaQuery";
import { familyAverage, RatingsProvider, useRatings } from "../ratings/RatingsProvider";
import { canEdit, isViewer, useAuth } from "../../lib/auth";
import { someoneWontEat, tasteText } from "../tastes/match";
import { AllergyGaps } from "../tastes/TasteBits";
import { FAVOURITES_MIN_AVERAGE, pickableChapters } from "../../lib/chapters";
import { minutes } from "../../lib/format";
import type { Chapter, RecipeRow } from "../../lib/types";
import { DancingMoose, MoosePointer, type MooseMode } from "./Moose";
import { setSoundOn, soundOn, tick, wakeAudio } from "./sounds";
import { chooseFanfare, chosenFanfare, FANFARES, fanfareName, fanfareTiming, playFanfare, resolveFanfare, stopFanfare, type FanfareChoice, type FanfareId } from "./fanfares";
import { WeeknightBadges } from "../../components/Weeknight";

/*
 * "What's for dinner?": a candy-coloured prize wheel of recipes, in the girls' design, with Chef
 * Moose as the pointer. Nothing is saved; it only reads the book.
 * - Dungeon recipes (and variations) are never on it, same as the book.
 * - Up to 10 slices; with more matching recipes, 10 are picked at random (Shuffle picks again).
 * - "Not tonight!" (the veto): once per spin, the result leaves the wheel (for this visit) and the
 *   wheel spins again straight away; that second result can't be vetoed. "Spin again" starts afresh.
 * - Sounds: a tick per slice (slowing with the wheel) and a ta-da; the mute button is remembered.
 * - Reduced motion: no spin, wobble, dance or confetti; the winner shows at once.
 */

type Choice = Pick<RecipeRow, "id" | "title" | "chapter_id" | "prep_min" | "cook_min" | "total_min" | "dungeon_at" | "ingredients" | "servings" | "weeknight_tags"> & {
  chapters: Pick<Chapter, "name" | "colour"> | null;
};

const MAX_SLICES = 10;
const SPIN_MS = 5200;
/** A pause on the landed slice before the winner card pops up. */
const REVEAL_MS = 450;
const FONT_URL = "https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&display=swap";
const FONT = "Fredoka, ui-rounded, system-ui, sans-serif";

/** The girls' candy colours, in order round the wheel. */
const CANDY = ["#FF4FA3", "#FFB703", "#2EC4B6", "#4CC9F0", "#9B5DE5"];
const INK = "#3B1F4A";

/** Minutes start to finish: the total if given, else prep + cook; null when the recipe doesn't say. */
export function timeNeeded(r: Pick<RecipeRow, "prep_min" | "cook_min" | "total_min">): number | null {
  if (r.total_min && r.total_min > 0) return r.total_min;
  const sum = (r.prep_min ?? 0) + (r.cook_min ?? 0);
  return sum > 0 ? sum : null;
}

/** Colour for slice i of n, so that no two neighbours match (not even the last and the first). */
function sliceColour(i: number, n: number) {
  let k = i % CANDY.length;
  if (i === n - 1 && n > 1 && k === 0) k = 1;
  return CANDY[k];
}

function shuffled<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Loads Fredoka from Google Fonts the first time the wheel opens (the rest of the app doesn't need it). */
function useFredoka() {
  useEffect(() => {
    if (document.querySelector(`link[href="${FONT_URL}"]`)) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = FONT_URL;
    document.head.append(link);
  }, []);
}

export function Component() {
  return (
    <RatingsProvider>
      <Spin />
    </RatingsProvider>
  );
}

function Spin() {
  useFredoka();
  const { status: ratingsStatus, members, ratingsFor, tastes, canSeeTastes } = useRatings();
  const tasteList = useMemo(() => Object.values(tastes), [tastes]);
  const canSkip = canSeeTastes && tasteList.some((p) => p.wont_eat.length || p.allergies.length);
  const [skipWontEat, setSkipWontEat] = useState(false);
  // Viewers (grandparents) can spin, but "Not tonight!" is for the family who eats it.
  const { profile } = useAuth();
  const mayVeto = !isViewer(profile);
  // From "This week": spinning for one day, and the winner can go straight onto it.
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const forParam = params.get("for");
  const planFor = forParam && /^\d{4}-\d{2}-\d{2}$/.test(forParam) && canEdit(profile) ? forParam : null;
  const [planError, setPlanError] = useState<string | null>(null);
  async function putOnPlan(r: Choice) {
    if (!planFor || !profile) return;
    setPlanError(null);
    // "Change" on the planner swaps that dish; otherwise the winner is added to the day.
    const replace = params.get("replace");
    const { error } = replace ? await changeDish(replace, { recipe: r }) : await planMeal(profile, planFor, { recipe: r });
    if (error) return setPlanError(`Couldn't plan it: ${error.message}`);
    stopFanfare();
    navigate(`/plan?week=${mondayOf(fromIso(planFor))}`);
  }
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [all, setAll] = useState<Choice[] | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Filters (defaults: any chapter, no filters)
  const [chapterId, setChapterId] = useState("");
  const [favOnly, setFavOnly] = useState(false);
  /** "Any", ⚡ Quick or 🍲 Slow cooker (works together with "Skip meals someone won't eat") */
  const [weeknight, setWeeknight] = useState<"any" | "quick" | "slow_cooker">("any");

  const [vetoed, setVetoed] = useState<Choice[]>([]);
  const [shuffleCount, setShuffleCount] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [landed, setLanded] = useState<Choice | null>(null);
  const [winner, setWinner] = useState<Choice | null>(null);
  const [vetoUsed, setVetoUsed] = useState(false);
  const [spinAfterVeto, setSpinAfterVeto] = useState(false);
  const [sound, setSound] = useState(soundOn);
  const [fanfare, setFanfare] = useState<FanfareChoice>(chosenFanfare);
  /** The fanfare actually playing for this winner ("Surprise me!" picks one each spin). */
  const [cardFanfare, setCardFanfare] = useState<FanfareId>("level");
  const [picking, setPicking] = useState(false);
  const fanfareStart = useRef(0);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const timers = useRef<number[]>([]);
  const wheelRef = useRef<HTMLDivElement>(null);
  const mooseRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    (async () => {
      const [ch, rc] = await Promise.all([
        supabase.from("chapters").select("*").order("sort_order"),
        supabase
          .from("recipes")
          .select("id, title, chapter_id, prep_min, cook_min, total_min, dungeon_at, ingredients, servings, weeknight_tags, chapters(name, colour)")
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
        (weeknight === "any" || (r.weeknight_tags ?? []).includes(weeknight)) &&
        (!skipWontEat || !canSkip || !someoneWontEat(tasteText(r), tasteList)),
    );
  }, [all, vetoed, chapterId, favOnly, weeknight, isFavourite, skipWontEat, canSkip, tasteList]);

  // Up to 10 slices, in a random order; shuffleCount picks a fresh 10.
  const slices = useMemo(
    () => shuffled(pool).slice(0, MAX_SLICES),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pool, shuffleCount],
  );

  const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));

  function spin() {
    if (spinning || slices.length === 0) return;
    if (soundRef.current) wakeAudio(); // sound may only start from a tap
    stopFanfare();
    const n = slices.length;
    const i = Math.floor(Math.random() * n);
    const a = 360 / n;
    // Land somewhere inside the slice (not always dead centre), with the slice's middle under the moose.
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
        // The card, the fanfare's first note and the moose's dance all start together.
        later(() => {
          fanfareStart.current = performance.now() + 30; // the fanfare's first note is scheduled 30 ms ahead
          const tune = resolveFanfare(fanfare);
          setCardFanfare(tune);
          setWinner(chosen);
          if (soundRef.current) playFanfare(tune);
        }, reduceMotion ? 0 : REVEAL_MS);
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
    if (!landed) return;
    if (soundRef.current) wakeAudio();
    setVetoed((v) => [...v, landed]);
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

  function toggleSound() {
    const on = !sound;
    setSound(on);
    setSoundOn(on);
    if (on) wakeAudio();
  }

  // Each time a slice passes under the moose: a tick, and he wobbles. Both slow with the wheel.
  useEffect(() => {
    if (!spinning || reduceMotion || slices.length < 2) return;
    const a = 360 / slices.length;
    let last = -1;
    let raf = 0;
    const step = () => {
      const el = wheelRef.current;
      if (el) {
        const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
        const deg = (Math.atan2(m.b, m.a) * 180) / Math.PI;
        const under = Math.floor(((((-deg) % 360) + 360) % 360) / a);
        if (last !== -1 && under !== last) {
          if (soundRef.current) tick();
          mooseRef.current?.animate(
            [{ transform: "rotate(-9deg)" }, { transform: "rotate(6deg)" }, { transform: "rotate(0deg)" }],
            { duration: 220, easing: "ease-out" },
          );
        }
        last = under;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [spinning, reduceMotion, slices.length]);

  const filtersChanged = () => {
    setWinner(null);
    setLanded(null);
  };

  const page = (body: React.ReactNode) => (
    <div className="flex min-h-full flex-1 flex-col border-t-[10px] border-[#FF4FA3] bg-[#FFF0F7] text-[#3B1F4A]" style={{ fontFamily: FONT }}>
      {body}
    </div>
  );

  if (error) return page(<p role="alert" className="p-6 text-[#E0218A]">Couldn't load the recipes: {error}</p>);
  if (!all || ratingsStatus === "loading") return page(<p className="p-6 text-lg">Getting the wheel ready…</p>);

  const anyFilter = !!chapterId || favOnly || weeknight !== "any" || (skipWontEat && canSkip);
  const canVeto = !!landed && !spinning && !vetoUsed && slices.length > 1;
  const chip = (on: boolean, ring: string) =>
    `tap flex items-center gap-2 rounded-full border-2 px-3.5 text-[15px] font-semibold transition-colors sm:px-4 sm:text-base disabled:opacity-45 ${
      on ? "border-[#FFD23F] bg-[#FFD23F]" : `bg-white ${ring} hover:bg-[#FFF7D6]`
    }`;
  const link = "tap font-semibold text-[#E0218A] underline decoration-2 underline-offset-2";

  return page(
    <div className="mx-auto flex w-full max-w-4xl flex-col items-center px-4 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
      <h2 className="text-center text-[2.1rem] leading-tight font-bold tracking-wide whitespace-nowrap text-[#E0218A] sm:text-5xl" style={{ fontFamily: FONT }}>
        What's for dinner?
      </h2>
      {planFor && (
        <p className="mt-1 flex flex-wrap items-center justify-center gap-x-3 text-center text-lg font-semibold text-[#7A4E8C]">
          <span>📅 Spinning for {dayLabel(planFor, "long")}</span>
          <Link to={`/plan?week=${mondayOf(fromIso(planFor))}`} className="tap inline-flex items-center font-semibold text-[#E0218A] underline decoration-2 underline-offset-2">
            Back to the plan
          </Link>
        </p>
      )}

      {all.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-lg">There are no recipes in the book to spin yet.</p>
          {canEdit(profile) && <Link to="/import" className="tap mt-4 inline-flex items-center rounded-full bg-[#FF4FA3] px-6 text-lg font-bold text-white">
            Import a recipe
          </Link>}
        </div>
      ) : (
        <>
          {/* Filters */}
          <div className="mt-3 flex w-full flex-wrap items-center justify-center gap-2">
            <label>
              <span className="sr-only">Chapter</span>
              <select
                className={`tap rounded-full border-2 px-3.5 text-[15px] font-semibold sm:px-4 sm:text-base ${
                  chapterId ? "border-[#FFD23F] bg-[#FFD23F]" : "border-[#FFD23F] bg-white"
                }`}
                style={{ fontFamily: FONT }}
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
              className={`${chip(favOnly, "border-[#FF8CC6]")} max-sm:order-last`}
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
            <div role="group" aria-label="Busy weeknight" className="flex gap-1.5">
              {([["any", "", "Any"], ["quick", "⚡", "Quick"], ["slow_cooker", "🍲", "Slow cooker"]] as const).map(([key, emoji, label]) => (
                <button
                  key={key}
                  type="button"
                  className={chip(weeknight === key, "border-[#4CC9F0]")}
                  aria-pressed={weeknight === key}
                  disabled={spinning}
                  onClick={() => {
                    setWeeknight(key);
                    filtersChanged();
                  }}
                >
                  {emoji && <span aria-hidden>{emoji}</span>} {label}
                </button>
              ))}
            </div>
            {canSkip && (
              <button
                type="button"
                className={chip(skipWontEat, "border-[#9B5DE5]")}
                aria-pressed={skipWontEat}
                disabled={spinning}
                title="Leaves out recipes with something on anyone's won't-eat or allergy list"
                onClick={() => {
                  setSkipWontEat((v) => !v);
                  filtersChanged();
                }}
              >
                <span aria-hidden>🙅</span> Skip meals someone won't eat
              </button>
            )}
          </div>

          <Link to="/globe" className="tap mt-2 inline-flex h-12 items-center rounded-full border-2 border-[#7B2CBF] bg-[#7B2CBF] px-5 text-base font-semibold text-white hover:bg-[#6A1FB0]" style={{ fontFamily: FONT }}>
            🌍 Spin the globe
          </Link>
          {profile?.role !== "viewer" && (
            <Link to="/ideas" className="tap mt-2 inline-flex h-12 items-center rounded-full border-2 border-[#9B5DE5] bg-white px-5 text-base font-semibold text-[#6B2FB3] hover:bg-[#F3EBFF]" style={{ fontFamily: FONT }}>
              ✨ Try something new
            </Link>
          )}

          <AllergyGaps className="mt-3 w-full max-w-xl" />

          {/* What's on the wheel */}
          <p className="mt-1 flex min-h-11 flex-wrap items-center justify-center gap-x-3 text-center text-[#7A4E8C]" aria-live="polite">
            {pool.length === 0 ? (
              <>
                <span>No recipes match{vetoed.length ? " (after “Not tonight!”)" : ""}.</span>
                {anyFilter && (
                  <button type="button" className={link} onClick={() => {
                    setChapterId(""); setFavOnly(false); setWeeknight("any"); setSkipWontEat(false); filtersChanged();
                  }}>
                    Clear filters
                  </button>
                )}
              </>
            ) : pool.length > MAX_SLICES ? (
              <>
                <span>{pool.length} recipes match · {MAX_SLICES} picked at random</span>
                <button type="button" className={link} disabled={spinning}
                  onClick={() => { setShuffleCount((s) => s + 1); filtersChanged(); }}>
                  Shuffle
                </button>
              </>
            ) : (
              <span>{pool.length === 1 ? "1 recipe" : `${pool.length} recipes`} on the wheel</span>
            )}
          </p>

          {/* The wheel, with Chef Moose on top. The box is the mockup's 480 × 560. */}
          <div className="relative aspect-[480/560] w-[min(100%,calc((100svh-21.5rem)*0.857),33rem)] min-w-64">
            <div
              ref={wheelRef}
              className="absolute"
              style={{
                left: "3.75%",
                top: "19.29%",
                width: "92.5%",
                height: "79.29%",
                transform: `rotate(${rotation}deg)`,
                transition: spinning && !reduceMotion ? `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.72, 0.08, 1)` : "none",
              }}
            >
              <CandyWheel slices={slices} landedId={landed?.id ?? null} />
            </div>
            <MoosePointer
              ref={mooseRef}
              className="absolute drop-shadow-md"
              style={{ left: "25%", top: 0, width: "50%", height: "28.57%", transformOrigin: "50% 81%" }}
            />
            {/* The peppermint in the middle spins the wheel too */}
            <button
              type="button"
              onClick={landed ? spinAgain : spin}
              disabled={spinning || slices.length === 0}
              aria-label="Spin the wheel"
              className="absolute size-[19%] min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{ left: "50%", top: "58.93%" }}
            />
          </div>

          <div className="mt-4 flex w-full max-w-md flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              className="tap h-16 min-w-44 flex-1 rounded-full bg-[#FF4FA3] px-10 text-[1.65rem] font-bold tracking-wide text-white shadow-[0_6px_0_#C2187A] transition-transform active:translate-y-1 active:shadow-[0_2px_0_#C2187A] disabled:opacity-70"
              style={{ fontFamily: FONT }}
              onClick={landed ? spinAgain : spin}
              disabled={spinning || slices.length === 0}
            >
              {spinning ? "Spinning…" : landed ? "SPIN AGAIN!" : "SPIN!"}
            </button>
            {landed && !winner && mayVeto && (
              <NotTonight canVeto={canVeto} vetoUsed={vetoUsed} onVeto={veto} className="h-16 px-7 text-xl" />
            )}
            <button
              type="button"
              onClick={toggleSound}
              aria-pressed={sound}
              aria-label={sound ? "Sound on (tap to mute)" : "Sound off (tap to turn on)"}
              title={sound ? "Mute" : "Turn sound on"}
              className="tap grid size-12 shrink-0 place-items-center rounded-full border-2 border-[#FF8CC6] bg-white text-[#E0218A] hover:bg-[#FFE3F1]"
            >
              <SpeakerIcon on={sound} />
            </button>
            <button
              type="button"
              onClick={() => setPicking(true)}
              disabled={spinning}
              aria-label="Pick our fanfare"
              title="Pick our fanfare"
              className="tap grid size-12 shrink-0 place-items-center rounded-full border-2 border-[#FF8CC6] bg-white text-[#E0218A] hover:bg-[#FFE3F1] disabled:opacity-50"
            >
              <GearIcon />
            </button>
          </div>

          {vetoed.length > 0 && (
            <p className="mt-3 flex flex-wrap items-center justify-center gap-x-3 text-center text-[#7A4E8C]">
              <span>Not tonight: {vetoed.map((v) => v.title).join(", ")}</span>
              <button type="button" className={link} disabled={spinning} onClick={() => { setVetoed([]); filtersChanged(); }}>
                Put back
              </button>
            </p>
          )}

          <p className="sr-only" aria-live="assertive">
            {spinning ? "Spinning…" : winner ? `Ta-da! Tonight it's ${winner.title}!` : ""}
          </p>
        </>
      )}

      {winner && (
        <WinnerCard
          winner={winner}
          canVeto={canVeto}
          mayVeto={mayVeto}
          vetoUsed={vetoUsed}
          celebrate={!reduceMotion}
          fanfare={cardFanfare}
          fanfareStart={fanfareStart.current}
          onVeto={veto}
          onSpinAgain={spinAgain}
          onClose={() => setWinner(null)}
          planFor={planFor}
          planError={planError}
          onPlan={() => void putOnPlan(winner)}
        />
      )}

      {picking && (
        <FanfarePicker
          chosen={fanfare}
          celebrate={!reduceMotion}
          onChoose={(id) => {
            setFanfare(id);
            chooseFanfare(id);
          }}
          onClose={() => {
            stopFanfare();
            setPicking(false);
          }}
        />
      )}
    </div>,
  );
}

function NotTonight({ canVeto, vetoUsed, onVeto, className }: { canVeto: boolean; vetoUsed: boolean; onVeto: () => void; className: string }) {
  return (
    <button
      type="button"
      className={`tap rounded-full border-4 border-[#3DDC97] bg-white font-bold text-[#1E8C5E] hover:bg-[#E9FBF3] disabled:opacity-50 ${className}`}
      style={{ fontFamily: FONT }}
      onClick={onVeto}
      disabled={!canVeto}
    >
      {vetoUsed ? "Already said no!" : "Not tonight!"}
    </button>
  );
}

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z" fill="currentColor" />
      {on ? <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /> : <path d="m16 9.5 5 5m0-5-5 5" />}
    </svg>
  );
}

function GearIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </svg>
  );
}

/**
 * Chef Moose's routine for one play of a fanfare: dance from the first note, pose on the final chord.
 * It runs on the fanfare's timing whether or not the sound is on. Reduced motion: he stays still.
 */
function useMooseShow(run: number, id: FanfareId, celebrate: boolean, startedAt?: number): MooseMode {
  const [mode, setMode] = useState<MooseMode>(celebrate && run ? "dance" : "still");
  useEffect(() => {
    if (!celebrate || !run) {
      setMode("still");
      return;
    }
    setMode("dance");
    // Count from when the fanfare started (it may have begun a few frames before this screen drew).
    const begun = startedAt ? performance.now() - startedAt : 0;
    const t = window.setTimeout(() => setMode("pose"), Math.max(0, fanfareTiming(id).poseMs - begun));
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, id, celebrate]);
  return mode;
}

/** "Pick our fanfare": play each one (with the moose doing his routine) and choose one for this device. */
function FanfarePicker({ chosen, celebrate, onChoose, onClose }: {
  chosen: FanfareChoice;
  celebrate: boolean;
  onChoose: (choice: FanfareChoice) => void;
  onClose: () => void;
}) {
  const [playing, setPlaying] = useState<FanfareId>(chosen === "surprise" ? "level" : chosen);
  const [run, setRun] = useState(0);
  const startedAt = useRef(0);
  const mode = useMooseShow(run, playing, celebrate, startedAt.current);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function play(id: FanfareId) {
    wakeAudio(); // a tap on Play is a clear ask to hear it
    playFanfare(id);
    startedAt.current = performance.now() + 30;
    setPlaying(id);
    setRun((r) => r + 1);
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex overflow-y-auto bg-[#3B1F4A]/40 p-3" style={{ fontFamily: FONT }}
      onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="fanfare-title"
        className="relative m-auto flex max-h-[calc(100svh-1.5rem)] w-full max-w-md flex-col rounded-[28px] border-[6px] border-[#FF8CC6] bg-white p-5 pb-3 text-[#3B1F4A] shadow-2xl">
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close"
          className="tap absolute top-1.5 right-1.5 grid place-items-center rounded-full text-3xl text-[#7A4E8C] hover:bg-[#FFF0F7]">
          ×
        </button>
        <h3 id="fanfare-title" className="text-center text-3xl font-bold text-[#E0218A]" style={{ fontFamily: FONT }}>Pick our fanfare</h3>
        <p className="mt-1 text-center leading-snug text-[#7A4E8C]">Plays when the wheel picks dinner. Saved on this device.</p>
        <DancingMoose mode={mode} className="mx-auto mt-1 h-20 w-auto shrink-0 short:h-14" />
        <p className="mb-2 min-h-6 text-center font-semibold text-[#9B5DE5]" aria-live="polite">
          {run ? `♪ ${fanfareName(playing)}` : ""}
        </p>
        <ul className="-mx-1 grid min-h-0 gap-2 overflow-y-auto overscroll-contain px-1 pb-1">
          {[{ id: "surprise" as const, name: "Surprise me!", blurb: "A different one every spin" }, ...FANFARES].map((f) => {
            const isChosen = f.id === chosen;
            // Previewing "Surprise me!" plays a random one (not the one just heard)
            const preview = () =>
              play(f.id === "surprise" ? FANFARES.map((x) => x.id).filter((id) => id !== playing)[Math.floor(Math.random() * (FANFARES.length - 1))] : f.id);
            return (
              <li key={f.id} className={`flex items-center gap-2 rounded-2xl border-2 p-2 pl-3 ${isChosen ? "border-[#FFD23F] bg-[#FFF7D6]" : "border-[#FFE3F1]"}`}>
                <div className="min-w-0 flex-1">
                  <p className="text-lg leading-tight font-semibold">{f.id === "surprise" && <span aria-hidden>🎲 </span>}{f.name}</p>
                  <p className="text-sm leading-tight text-[#7A4E8C]">{f.blurb}</p>
                </div>
                <button type="button" onClick={preview} aria-label={f.id === "surprise" ? "Play a surprise" : `Play ${f.name}`}
                  className="tap grid size-12 shrink-0 place-items-center rounded-full bg-[#4CC9F0] text-white hover:bg-[#2fb6e0]">
                  <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="currentColor"><path d="M8 5.5v13l11-6.5Z" /></svg>
                </button>
                <button type="button" onClick={() => onChoose(f.id)} aria-pressed={isChosen}
                  className={`tap h-12 min-w-24 shrink-0 rounded-full px-3 text-base font-semibold ${isChosen ? "bg-[#FF4FA3] text-white" : "border-2 border-[#FF4FA3] text-[#E0218A] hover:bg-[#FFF0F7]"}`}>
                  {isChosen ? "Ours ✓" : "Choose"}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

/** The candy wheel: pink rim with candy dots, bright slices with white dividers, peppermint middle. */
function CandyWheel({ slices, landedId }: { slices: Choice[]; landedId: string | null }) {
  const R = 200;
  const n = slices.length;
  const a = n ? 360 / n : 360;
  const at = (r: number, deg: number) => {
    const t = (deg * Math.PI) / 180;
    return `${(r * Math.sin(t)).toFixed(2)} ${(-r * Math.cos(t)).toFixed(2)}`;
  };
  const slicePath = (start: number) =>
    n === 1
      ? `M0 ${-R}A${R} ${R} 0 1 1 0 ${R}A${R} ${R} 0 1 1 0 ${-R}Z`
      : `M0 0 L${at(R, start)} A${R} ${R} 0 ${a > 180 ? 1 : 0} 1 ${at(R, start + a)} Z`;
  // Up to 6 slices: names sit across the slice, like the mockup. More: they read out from the middle.
  const across = n <= 6;
  const fontSize = n <= 3 ? 24 : across ? 18 : 16;
  const lineChars = n <= 3 ? 14 : across ? 13 : 11;

  return (
    <svg viewBox="-222 -222 444 444" className="size-full drop-shadow-lg" role="img"
      aria-label={n ? `Wheel with ${n} recipes: ${slices.map((s) => s.title).join(", ")}` : "Empty wheel"}>
      <circle r={222} fill="#FF8CC6" />
      {Array.from({ length: 24 }, (_, i) => {
        const t = (i * 15 * Math.PI) / 180;
        return <circle key={i} cx={211 * Math.sin(t)} cy={-211 * Math.cos(t)} r="7" fill={i % 2 ? "#FFFFFF" : "#FFF3A3"} />;
      })}
      {n === 0 && <circle r={R} fill="#FFFFFF" />}
      {slices.map((s, i) => {
        const start = i * a;
        const mid = start + a / 2;
        const lines = wrapTitle(s.title, lineChars);
        let transform: string;
        let x = 0;
        let anchor: "middle" | "start" | "end" = "middle";
        if (across) {
          const r = n === 1 ? R * 0.5 : R * 0.62;
          const [px, py] = at(r, mid).split(" ");
          transform = `translate(${px} ${py}) rotate(${mid > 90 && mid < 270 ? mid - 180 : mid})`;
        } else {
          const flip = mid > 180; // left half: turn the text so it isn't upside down
          transform = `rotate(${flip ? mid + 90 : mid - 90})`;
          x = flip ? -(R - 16) : R - 16;
          anchor = flip ? "start" : "end";
        }
        return (
          <g key={s.id}>
            <path d={slicePath(start)} fill={sliceColour(i, n)} stroke="#FFFFFF" strokeWidth={n === 1 ? 0 : 4} strokeLinejoin="round" />
            {landedId === s.id && <path d={slicePath(start)} fill="#FFFFFF" className="wheel-glow" />}
            <text
              transform={transform}
              textAnchor={anchor}
              dominantBaseline="central"
              fill="#FFFFFF"
              stroke={INK}
              strokeWidth={3.2}
              strokeLinejoin="round"
              paintOrder="stroke"
              fontSize={fontSize}
              fontWeight={600}
              fontFamily={FONT}
            >
              {lines.map((line, k) => (
                <tspan key={k} x={x} y={(k - (lines.length - 1) / 2) * fontSize * 1.12}>
                  {line}
                </tspan>
              ))}
            </text>
          </g>
        );
      })}
      {/* Red-and-white peppermint swirl */}
      <circle r={44} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth={6} />
      <circle r={19} fill="none" stroke="#E63946" strokeWidth={38} strokeDasharray="9.95 9.95" />
      <circle r={40} fill="none" stroke="#FFFFFF" strokeWidth={4} />
      <circle r={44} fill="none" stroke="#FFD1E6" strokeWidth={2} />
    </svg>
  );
}

/** Splits a name into at most two lines of about `max` letters, breaking between words. */
function wrapTitle(title: string, max: number): string[] {
  const cut = (s: string) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
  const words = title.replace(/\s+-\s+/g, " – ").split(/\s+/);
  const lines: string[] = [];
  let line = "";
  let used = 0;
  for (const w of words) {
    if (!line) line = w;
    else if (`${line} ${w}`.length <= max) line += ` ${w}`;
    else {
      lines.push(line);
      line = w;
      if (lines.length === 2) break;
    }
    used++;
  }
  if (lines.length < 2 && line) lines.push(line);
  const out = lines.slice(0, 2).map(cut);
  // Words left over: show that the name carries on.
  if (used < words.length && out.length === 2 && !out[1].endsWith("…")) {
    out[1] = out[1].length >= max ? `${out[1].slice(0, max - 1).trimEnd()}…` : `${out[1]}…`;
  }
  return out;
}

const CONFETTI = Array.from({ length: 48 }, (_, i) => ({
  x: Math.round(Math.cos((i / 48) * Math.PI * 2) * (100 + ((i * 37) % 120))),
  y: Math.round(Math.sin((i / 48) * Math.PI * 2) * (80 + ((i * 53) % 110)) + 90),
  r: (i * 73) % 540,
  colour: [...CANDY, "#FFD23F", "#3DDC97"][i % 7],
  delay: (i % 6) * 30,
  round: i % 3 === 0,
}));

function WinnerCard(props: {
  winner: Choice;
  canVeto: boolean;
  /** False for viewers: no "Not tonight!" button */
  mayVeto: boolean;
  vetoUsed: boolean;
  celebrate: boolean;
  onVeto: () => void;
  onSpinAgain: () => void;
  onClose: () => void;
  fanfare: FanfareId;
  fanfareStart: number;
  /** Spinning for a day of the meal plan: a button to put the winner on it */
  planFor: string | null;
  planError: string | null;
  onPlan: () => void;
}) {
  const { winner, canVeto, mayVeto, vetoUsed, celebrate, fanfare, fanfareStart, onVeto, onSpinAgain, onClose, planFor, planError, onPlan } = props;
  // The card opens with the fanfare's first note; the pose is timed from when the fanfare began.
  const mooseMode = useMooseShow(1, fanfare, celebrate, fanfareStart);
  const openRef = useRef<HTMLAnchorElement>(null);
  const time = timeNeeded(winner);

  useEffect(() => {
    openRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pill = "tap inline-flex h-14 items-center justify-center rounded-full px-6 text-lg font-semibold";

  return createPortal(
    <div className="fixed inset-0 z-50 flex overflow-y-auto bg-[#3B1F4A]/40 p-3" onClick={(e) => e.target === e.currentTarget && onClose()}
      style={{ fontFamily: FONT }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="winner-title"
        className={`relative m-auto w-full max-w-md rounded-[28px] border-[6px] border-dashed border-[#FFD23F] bg-white px-5 pt-5 pb-5 text-center text-[#3B1F4A] shadow-2xl ${celebrate ? "pop-in" : ""}`}
      >
        {celebrate && (
          <div aria-hidden className="pointer-events-none absolute top-1/3 left-1/2">
            {CONFETTI.map((c, i) => (
              <span
                key={i}
                className={`confetti absolute block ${c.round ? "size-2.5 rounded-full" : "h-3.5 w-2 rounded-sm"}`}
                style={{ background: c.colour, "--x": `${c.x}px`, "--y": `${c.y}px`, "--r": `${c.r}deg`, animationDelay: `${c.delay}ms` } as React.CSSProperties}
              />
            ))}
          </div>
        )}
        <button type="button" onClick={onClose} aria-label="Close" className="tap absolute top-1.5 right-1.5 grid place-items-center rounded-full text-3xl text-[#7A4E8C] hover:bg-[#FFF0F7]">
          ×
        </button>
        <p className="text-xl font-semibold text-[#9B5DE5]">Ta-da! Tonight it's…</p>
        <h3 id="winner-title" className="mt-1 text-[2rem] leading-[1.05] font-bold text-balance text-[#E0218A] sm:text-5xl" style={{ fontFamily: FONT }}>
          {winner.title}!
        </h3>
        {(winner.chapters || time) && (
          <p className="mt-2 flex flex-wrap items-center justify-center gap-x-4 text-[#7A4E8C]">
            {winner.chapters && (
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-3 rounded-full" style={{ background: winner.chapters.colour }} />
                {winner.chapters.name}
              </span>
            )}
            {time && <span>⏱ {minutes(time)}</span>}
            <WeeknightBadges tags={winner.weeknight_tags} />
          </p>
        )}
        <DancingMoose mode={mooseMode}className="mx-auto mt-1 h-[clamp(7.5rem,22svh,15rem)] w-auto" />
        <div className="mt-2 grid gap-2">
          {planFor && (
            <button type="button" className={`${pill} bg-[#2EC4B6] text-white hover:bg-[#25a99d]`} onClick={onPlan}>
              📅 Put it on {dayLabel(planFor)}
            </button>
          )}
          {planError && <p role="alert" className="text-[#E0218A]">{planError}</p>}
          <div className="grid grid-cols-2 gap-2">
            <Link ref={openRef} to={`/book/${winner.id}`} className={`${pill} bg-[#9B5DE5] text-white hover:bg-[#8746d9]`}>
              Open recipe
            </Link>
            <button type="button" className={`${pill} border-[3px] border-[#FF4FA3] bg-white text-[#E0218A] hover:bg-[#FFF0F7]`} onClick={onSpinAgain}>
              Spin again
            </button>
          </div>
          {mayVeto && <NotTonight canVeto={canVeto} vetoUsed={vetoUsed} onVeto={onVeto} className="h-14 text-lg" />}
          {mayVeto && canVeto && <p className="text-sm text-[#7A4E8C]">One “Not tonight!” per spin: it takes this off the wheel and spins again.</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
