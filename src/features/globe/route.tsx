import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { Profile } from "../../lib/types";
import { useMediaQuery } from "../../lib/useMediaQuery";
import { CONTINENTS, flagOf, type Country } from "../passport/countries";
import { loadStamps, sourceName } from "../passport/api";
import { WorldMap } from "../passport/WorldMap";
import { soundOn, setSoundOn, tick, wakeAudio } from "../spin/sounds";
import { chosenFanfare, fanfareTiming, playFanfare, resolveFanfare, stopFanfare } from "../spin/fanfares";
import type { MooseMode } from "../spin/Moose";
import { planMeal, type Dish } from "../plan/api";
import { DayChooser } from "../plan/Sheet";
import { NightSheet } from "../plan/NightPicker";
import { addDays, dayLabel, iso, mondayOf, fromIso, nightLabel } from "../plan/week";
import { aNight, theName, countryFact, fillWedges, mooseDishes, nightName, poolOf, type BookDish, type Fact, type MooseDish, type Pool } from "./api";
import { Flapper, GlobeWheel } from "./GlobeWheel";
import { GameShowMoose } from "./GameShowMoose";
import { ConfettiBurst } from "./Quiz";

/*
 * Spin the globe: a game-show wheel of countries. It lands on one, the lights chase, the fanfare plays and
 * Moose cheers; then the map zooms to the country, with a checked fun fact and what to do next:
 * recipes we have, Moose's dish ideas, a recipe from the web, and planning (or requesting) a country night.
 * - Everyone (viewers too) can spin and read the facts.
 * - Moose's dishes and "Find a recipe online": not for viewers. Plan a night: Owner/Editor. Request: kids.
 */

const SPIN_MS = 6200;
const WINDUP_MS = 420;
const CARD_DELAY_MS = 1900;

export function Component() {
  const { profile } = useAuth();
  if (!profile) return null;
  return <Globe me={profile} />;
}

function Globe({ me }: { me: Profile }) {
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [book, setBook] = useState<BookDish[] | null>(null);
  const [stamped, setStamped] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pool, setPool] = useState<Pool>("anywhere");
  const [shuffle, setShuffle] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [transition, setTransition] = useState("none");
  const [spinning, setSpinning] = useState(false);
  const [landed, setLanded] = useState<number | null>(null);
  const [winner, setWinner] = useState<Country | null>(null);
  const [sound, setSound] = useState(soundOn);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const wheelRef = useRef<HTMLDivElement>(null);
  const flapRef = useRef<SVGGElement>(null);
  const timers = useRef<number[]>([]);
  const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));

  useEffect(() => {
    (async () => {
      const [rc, st] = await Promise.all([
        supabase.from("recipes").select("id, title, origin_country, servings, ingredients").is("parent_recipe_id", null).is("dungeon_at", null).order("title"),
        loadStamps(),
      ]);
      if (rc.error) return setError(rc.error.message);
      setBook((rc.data ?? []) as BookDish[]);
      setStamped(new Set(st.stamps.map((s) => s.country)));
    })();
    const t = timers.current;
    return () => {
      t.forEach(clearTimeout);
      stopFanfare();
    };
  }, []);

  const choices = useMemo(() => (book ? poolOf(pool, book, stamped) : []), [book, pool, stamped]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const wedges = useMemo(() => fillWedges(choices), [choices, shuffle]);

  function spin() {
    if (spinning || wedges.length < 2) return;
    if (soundRef.current) wakeAudio();
    stopFanfare();
    const n = wedges.length;
    const i = Math.floor(Math.random() * n);
    const a = 360 / n;
    const target = -((i + 0.5) * a + (Math.random() - 0.5) * a * 0.6);
    const start = rotation;
    const delta = (((target - start) % 360) + 360) % 360;
    const turns = reduceMotion ? 0 : 360 * (6 + Math.floor(Math.random() * 2));
    setWinner(null);
    setLanded(null);
    setSpinning(true);
    const go = () => {
      setTransition(reduceMotion ? "none" : `transform ${SPIN_MS}ms cubic-bezier(0.17, 0.67, 0.12, 1)`);
      setRotation(start + turns + delta);
      later(() => {
        setSpinning(false);
        setLanded(i);
        if (!reduceMotion) navigator.vibrate?.([30, 50, 90]);
        if (soundRef.current) playFanfare(resolveFanfare(chosenFanfare()));
        later(() => setWinner(wedges[i]), reduceMotion ? 300 : CARD_DELAY_MS);
      }, reduceMotion ? 50 : SPIN_MS);
    };
    if (reduceMotion) return go();
    // The wind-up: a little pull back before the big spin.
    setTransition(`transform ${WINDUP_MS}ms cubic-bezier(0.3, 0, 0.5, 1)`);
    setRotation(start - 16);
    later(go, WINDUP_MS);
  }

  // Each peg that passes the flapper: a tick, and the flapper kicks. Both slow down with the wheel.
  useEffect(() => {
    if (!spinning || reduceMotion || wedges.length < 2) return;
    const a = 360 / wedges.length;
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
          flapRef.current?.animate([{ transform: "rotate(26deg)" }, { transform: "rotate(-6deg)" }, { transform: "rotate(0deg)" }], { duration: 200, easing: "ease-out" });
        }
        last = under;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [spinning, reduceMotion, wedges.length]);

  function choosePool(p: Pool) {
    setPool(p);
    setLanded(null);
    setWinner(null);
  }

  const chip = (on: boolean) =>
    `tap flex min-h-12 items-center gap-1.5 rounded-full border-2 px-4 text-base font-bold whitespace-nowrap transition-colors disabled:opacity-50 ${
      on ? "border-[#FFD23F] bg-[#FFD23F] text-[#2B0A3D]" : "border-[#FFD23F]/50 bg-white/10 text-white hover:bg-white/20"
    }`;
  const options: [Pool, string][] = [
    ["anywhere", "🎲 Anywhere"],
    ["new", "✨ New stamps only"],
    ["book", "📖 From our book"],
    ...CONTINENTS.map((c) => [c, c] as [Pool, string]),
  ];

  return (
    <div className="globe-stage flex min-h-full shrink-0 grow flex-col overflow-x-clip text-white">
      <div className="mx-auto flex w-full max-w-4xl flex-col items-center px-3 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
        <h2 className="text-center font-display text-[2.2rem] leading-tight font-black tracking-wide text-[#FFD23F] drop-shadow-[0_3px_0_#D62839] sm:text-5xl">
          🌍 Spin the globe!
        </h2>
        <p className="mt-1 text-center text-lg text-white/85">Where in the world are we eating next?</p>

        {error && <p role="alert" className="mt-4 rounded-xl bg-white/90 p-3 text-accent">Couldn't load: {error}</p>}

        {/* What fills the wheel */}
        <div role="radiogroup" aria-label="Which countries go on the wheel" className="mt-3 flex w-full flex-wrap justify-center gap-2">
          {options.map(([p, label]) => (
            <button key={p} type="button" role="radio" aria-checked={pool === p} disabled={spinning} onClick={() => choosePool(p)} className={chip(pool === p)}>
              {label}
            </button>
          ))}
        </div>
        <p className="mt-2 flex min-h-12 flex-wrap items-center justify-center gap-x-3 text-center text-white/85" aria-live="polite">
          {!book ? (
            "Getting the countries…"
          ) : choices.length < 2 ? (
            pool === "book" ? "Our book needs recipes from at least 2 countries for this." : pool === "new" ? "Wow, you've tasted everywhere! Pick another option." : "Not enough countries here."
          ) : (
            <>
              <span>{choices.length > wedges.length ? `${wedges.length} of ${choices.length} countries` : `${choices.length} ${choices.length === 1 ? "country" : "countries"}`} on the wheel</span>
              <button type="button" disabled={spinning} onClick={() => { setShuffle((s) => s + 1); setLanded(null); setWinner(null); }}
                className="tap inline-flex min-h-12 items-center gap-1 rounded-full border-2 border-white/40 px-4 font-bold hover:bg-white/15 disabled:opacity-50">
                🔀 Shuffle wedges
              </button>
            </>
          )}
        </p>

        {/* The wheel, with its flapper */}
        <div className="relative mt-2 aspect-square w-[min(100%,calc(100svh-24rem),34rem)] min-w-72">
          <div aria-hidden className="absolute inset-[-6%] rounded-full bg-[radial-gradient(circle,rgba(255,230,150,0.35),transparent_65%)]" />
          <div ref={wheelRef} className="absolute inset-[3%]" style={{ transform: `rotate(${rotation}deg)`, transition }}>
            <GlobeWheel wedges={wedges} landed={landed} chase={landed != null} />
          </div>
          <Flapper ref={flapRef} />
          <button type="button" onClick={spin} disabled={spinning || wedges.length < 2} aria-label="Spin the globe"
            className="absolute top-1/2 left-1/2 size-[21%] min-h-12 min-w-12 -translate-x-1/2 -translate-y-1/2 rounded-full" />
        </div>

        <div className="mt-4 flex w-full max-w-md items-center justify-center gap-3">
          <button type="button" onClick={spin} disabled={spinning || wedges.length < 2}
            className="tap h-16 min-w-48 flex-1 rounded-full border-4 border-[#FFE08A] bg-[#D62839] px-8 font-display text-[1.9rem] font-black tracking-widest text-white shadow-[0_6px_0_#8E1520] transition-transform active:translate-y-1 active:shadow-[0_2px_0_#8E1520] disabled:opacity-70">
            {spinning ? "SPINNING…" : landed != null ? "SPIN AGAIN!" : "SPIN!"}
          </button>
          <button type="button" aria-pressed={sound} aria-label={sound ? "Sound on (tap to mute)" : "Sound off (tap to turn on)"}
            onClick={() => { const on = !sound; setSound(on); setSoundOn(on); if (on) wakeAudio(); }}
            className="tap grid size-14 shrink-0 place-items-center rounded-full border-2 border-[#FFD23F]/70 bg-white/10 text-2xl hover:bg-white/20">
            <span aria-hidden>{sound ? "🔊" : "🔇"}</span>
          </button>
        </div>
        <p className="sr-only" aria-live="assertive">{spinning ? "Spinning…" : landed != null ? `The globe says ${wedges[landed]?.name}!` : ""}</p>
        <Link to="/passport" className="tap mt-4 inline-flex min-h-12 items-center font-semibold text-[#FFD23F] underline decoration-2 underline-offset-4">
          🛂 Our passports
        </Link>
      </div>

      {winner && book && (
        <Landed
          me={me}
          country={winner}
          book={book.filter((r) => r.origin_country === winner.code)}
          celebrate={!reduceMotion}
          onSpinAgain={() => { setWinner(null); spin(); }}
          onClose={() => setWinner(null)}
        />
      )}
    </div>
  );
}

/** After the wheel stops: the country, its map and fact, and what to do next. */
function Landed({ me, country, book, celebrate, onSpinAgain, onClose }: {
  me: Profile;
  country: Country;
  book: BookDish[];
  celebrate: boolean;
  onSpinAgain: () => void;
  onClose: () => void;
}) {
  const editor = canEdit(me);
  const kid = me.role === "kid";
  const viewer = me.role === "viewer";
  const [mode, setMode] = useState<MooseMode>(celebrate ? "dance" : "pose");
  const [zoomed, setZoomed] = useState(!celebrate);
  const [fact, setFact] = useState<Fact | null>(null);
  const [factError, setFactError] = useState(false);
  const [dishes, setDishes] = useState<MooseDish[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [mooseError, setMooseError] = useState<string | null>(null);
  const [planning, setPlanning] = useState<Dish | null>(null);
  /** Kids: what they're asking for, while they choose the night */
  const [requesting, setRequesting] = useState<{ what?: { recipe: BookDish } | { name: string } } | null>(null);
  const [plan, setPlan] = useState<Record<string, { title: string }[]>>({});
  const [toast, setToast] = useState<{ text: string; link?: string } | null>(null);
  const night = nightName(country.code);

  useEffect(() => {
    let live = true;
    void countryFact(country.code).then((r) => {
      if (!live) return;
      if (r.data) setFact(r.data);
      else setFactError(true);
    });
    const t1 = window.setTimeout(() => setZoomed(true), 500);
    const t2 = window.setTimeout(() => setMode("pose"), celebrate ? Math.min(fanfareTiming(resolveFanfare(chosenFanfare())).poseMs, 2600) : 0);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      live = false;
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener("keydown", onKey);
    };
  }, [country.code, celebrate, onClose]);

  async function askMoose() {
    setAsking(true);
    setMooseError(null);
    const r = await mooseDishes(country.code);
    setAsking(false);
    if (r.error) return setMooseError(r.error);
    setDishes(r.data!.dishes);
  }

  /** Grown-ups: choose a day (today and the next 13). */
  async function startPlan(dish: Dish) {
    const from = iso(new Date());
    const { data } = await supabase.from("meal_plan").select("day, title").eq("slot", "dinner").gte("day", from).lte("day", addDays(from, 13)).order("position");
    const byDay: Record<string, { title: string }[]> = {};
    for (const row of (data ?? []) as { day: string; title: string }[]) (byDay[row.day] ??= []).push(row);
    setPlan(byDay);
    setPlanning(dish);
  }
  async function planOn(day: string) {
    const dish = planning!;
    setPlanning(null);
    const { error } = await planMeal(me, day, dish);
    if (error) return setToast({ text: `Couldn't plan it: ${error.message}` });
    setToast({ text: `🌍 ${night} is on ${dayLabel(day, "long")}!`, link: `/plan?week=${mondayOf(fromIso(day))}` });
  }
  const nightDish = (what?: { recipe: BookDish } | { name: string }): Dish => {
    if (!what) return { title: `🌍 ${night}`, country: country.code };
    if ("recipe" in what) return { recipe: { ...what.recipe, title: `🌍 ${night}: ${what.recipe.title}` }, country: country.code };
    return { title: `🌍 ${night}: ${what.name}`, country: country.code };
  };

  /** Kids: ask a grown-up for the night (with the dish they liked, if any). */
  async function request(what: { recipe: BookDish } | { name: string } | undefined, day: string | null) {
    const row = {
      country: country.code,
      recipe_id: what && "recipe" in what ? what.recipe.id : null,
      dish: what ? ("recipe" in what ? what.recipe.title : what.name).slice(0, 80) : null,
      wanted_day: day,
      requested_by: me.id,
      household_id: me.household_id,
    };
    const { error } = await supabase.from("meal_requests").insert(row);
    if (error?.code === "23505") return setToast({ text: `You've already asked for ${aNight(country.code)}!` });
    if (error) return setToast({ text: `Couldn't send that: ${error.message}` });
    setToast({ text: `🙋 Asked for ${aNight(country.code)}${day ? ` for ${nightLabel(day)}` : ""}! A grown-up will see it on This week.` });
  }

  const doButtons = (what?: { recipe: BookDish } | { name: string }, small = false) => {
    const size = small ? "h-12 px-4 text-base" : "h-14 px-5 text-lg";
    if (editor) return <button type="button" className={`btn-primary ${size}`} onClick={() => void startPlan(nightDish(what))}>📅 Plan {what ? "it" : aNight(country.code)}</button>;
    if (kid) return <button type="button" className={`btn-primary ${size}`} onClick={() => setRequesting({ what })}>🙋 Request {what ? "this!" : `${aNight(country.code)}!`}</button>;
    return null;
  };

  // Map zoom: move the pin to the middle and scale up (kept inside the map).
  const k = 2.6;
  const fx = country.x / 360;
  const fy = country.y / 144;
  const tx = Math.min(0, Math.max(1 - k, 0.5 - k * fx)) * 100;
  const ty = Math.min(0, Math.max(1 - k, 0.5 - k * fy)) * 100;

  return createPortal(
    <div className="fixed inset-0 z-50 flex overflow-y-auto bg-[#12061F]/70 p-3" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="landed-title"
        className={`relative m-auto w-full max-w-lg min-w-0 rounded-[28px] border-[6px] border-[#FFD23F] bg-paper px-4 pt-4 pb-5 text-ink shadow-2xl sm:px-6 ${celebrate ? "pop-in" : ""}`}>
        {celebrate && <ConfettiBurst className="top-24" />}
        <button type="button" onClick={onClose} aria-label="Close" className="tap absolute top-1.5 right-1.5 grid size-12 place-items-center rounded-full text-3xl text-ink-soft hover:bg-paper-deep">×</button>

        <div className="flex items-end justify-center gap-2">
          <GameShowMoose mode={mode} className="h-28 w-28 shrink-0 sm:h-36 sm:w-40" />
          <div className="min-w-0 pb-2 text-left">
            <p className="text-lg font-bold text-[#7B2CBF]">The globe says…</p>
            <h3 id="landed-title" className="font-display text-[clamp(1.6rem,8vw,2.4rem)] leading-none font-black break-words text-[#D62839] sm:text-5xl">
              {country.name}!
            </h3>
            <p className="mt-1 text-lg">
              <span aria-hidden className="mr-1 text-2xl">{flagOf(country.code)}</span>
              {country.continent}
            </p>
          </div>
        </div>

        {/* The map zooms in to the pin */}
        <div className="mt-3 overflow-hidden rounded-2xl border-2 border-rule">
          <div className="globe-zoom" style={{ transform: zoomed ? `translate(${tx}%, ${ty}%) scale(${k})` : "none" }}>
            <WorldMap pin={country.code} label={`World map with a pin on ${country.name}`} />
          </div>
        </div>

        {/* Fun fact */}
        <div className="mt-3 rounded-2xl bg-[#FFF3C4] p-4 text-lg" aria-live="polite">
          <p className="text-sm font-bold tracking-widest text-[#7A4E08] uppercase">Fun fact</p>
          {!fact && !factError && <p className="mt-1 text-ink-soft">🔎 Chef Moose is looking one up…</p>}
          {factError && <p className="mt-1 text-ink-soft">Couldn't get a fun fact right now.</p>}
          {fact && fact.fact && (
            <>
              <p className="mt-1">{fact.fact}</p>
              {fact.source && (
                <a href={fact.source} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-base text-accent underline underline-offset-2">
                  From {sourceName(fact.source)} ↗
                </a>
              )}
            </>
          )}
          {fact && !fact.fact && <p className="mt-1 text-ink-soft">{fact.later ? "Chef Moose has looked up lots of facts today. Try this one tomorrow!" : `Chef Moose couldn't find a fact he could check for ${country.name} this time.`}</p>}
        </div>

        {/* 1. Recipes we have */}
        <section className="mt-4">
          <h4 className="font-display text-xl font-semibold">📖 Recipes we have</h4>
          {book.length ? (
            <ul className="mt-1 divide-y divide-rule/70">
              {book.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                  <Link to={`/book/${r.id}`} className="tap inline-flex min-w-0 flex-1 items-center text-lg font-semibold text-accent underline underline-offset-2">{r.title}</Link>
                  {doButtons({ recipe: r }, true)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-ink-soft">No {country.name} recipes in our book yet.</p>
          )}
        </section>

        {/* 2. Moose's ideas */}
        {!viewer && (
          <section className="mt-4">
            <h4 className="font-display text-xl font-semibold">🫎 Ask Chef Moose for a dish</h4>
            {!dishes && (
              <button type="button" className="btn-ghost mt-2 h-14 w-full text-lg" disabled={asking} onClick={() => void askMoose()}>
                {asking ? "Chef Moose is thinking…" : `What should we try from ${theName(country.name)}?`}
              </button>
            )}
            {mooseError && <p role="alert" className="mt-2 rounded-xl bg-accent/10 p-3 text-accent">{mooseError}</p>}
            {dishes && (
              <ul className="mt-2 space-y-2">
                {dishes.map((d) => (
                  <li key={d.name} className="rounded-2xl border-2 border-[#7B2CBF]/30 bg-white/80 p-3">
                    <p className="text-lg font-bold">{d.name}</p>
                    <p>{d.what}</p>
                    {d.kids && <p className="text-ink-soft">😋 {d.kids}</p>}
                    {d.heads_up && <p className="mt-1 rounded-lg bg-[#FDF3DC] p-2 text-[#7A4E08]">⚠️ {d.heads_up}</p>}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {doButtons({ name: d.name }, true)}
                      <Link to={`/ideas?country=${country.code}`} className="btn-ghost h-12 px-4">🔎 Find it online</Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* 3. The web, and the night itself */}
        <div className="mt-4 grid gap-2">
          {!viewer && (
            <Link to={`/ideas?country=${country.code}`} className="btn-ghost h-14 text-lg">
              🔎 Find a recipe online <span className="text-sm font-normal text-ink-soft">(uses one of today's searches)</span>
            </Link>
          )}
          {doButtons()}
          <button type="button" className="tap h-14 rounded-full border-4 border-[#FFE08A] bg-[#D62839] font-display text-xl font-black tracking-wider text-white shadow-[0_4px_0_#8E1520]" onClick={onSpinAgain}>
            SPIN AGAIN!
          </button>
        </div>

        {toast && (
          <div role="status" className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-ink px-4 py-3 text-paper">
            <span className="min-w-0 flex-1">{toast.text}</span>
            {toast.link && <Link to={toast.link} className="tap inline-flex items-center font-semibold text-[#FFD23F] underline">See the plan</Link>}
          </div>
        )}
      </div>

      {requesting && (
        <NightSheet
          heading={`🌍 ${night}${requesting.what ? `: ${"recipe" in requesting.what ? requesting.what.recipe.title : requesting.what.name}` : ""}`}
          action="🙋 Ask for it!"
          onDone={(day) => {
            setRequesting(null);
            void request(requesting.what, day);
          }}
          onClose={() => setRequesting(null)}
        />
      )}
      {planning && (
        <DayChooser
          heading={`Which day for the ${night}?`}
          days={Array.from({ length: 14 }, (_, i) => addDays(iso(new Date()), i))}
          plan={plan}
          onPick={(day) => void planOn(day)}
          onClose={() => setPlanning(null)}
        />
      )}
    </div>,
    document.body,
  );
}
