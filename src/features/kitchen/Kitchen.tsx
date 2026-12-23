import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "../../lib/supabase";
import { canEdit } from "../../lib/auth";
import type { Profile } from "../../lib/types";
import { WeeknightBadges } from "../../components/Weeknight";
import { WheelIcon } from "../../components/WheelIcon";
import { ContentsIcon } from "../../components/ContentsIcon";
import { DancingMoose } from "../spin/Moose";
import { useLive } from "../plan/api";
import { weekdayOf } from "../plan/busy";
import { fromIso, iso } from "../plan/week";
import { saveKitchen, savedKitchen, sendSkip, setSkip, skipsKitchen, type Dinner, type KitchenData, type Who } from "./visit";
import { friendlyLine, greeting, headsUp } from "./words";

/*
 * "Chef Moose's Kitchen": the welcome screen before the book (when it shows: visit.ts and AppShell).
 * - Shows what's saved on this device at once, then today's plan from the book. Nothing here asks Claude.
 * - No signal: the greeting, the saved dinner and a note; the buttons wait for the signal.
 * - Phone (and an upright tablet): one column. Sideways (kitchen-wide): Moose on a terracotta panel on the left.
 */

const OPEN_MS = 850;
/** How long the cover takes to open (0 for people who asked for less motion). */
export const openingMs = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : OPEN_MS);

type PlanRow = {
  id: string; recipe_id: string | null; title: string; country: string | null; servings: number | null;
  recipes: { title: string; servings: number | null; weeknight_tags: string[] | null; cook_min: number | null; total_min: number | null } | null;
};

async function fetchKitchen(me: Who): Promise<KitchenData | null> {
  const day = iso(new Date());
  const viewer = me.role === "viewer"; // viewers can't see the plan
  const [plan, settings, busy, facts, asks] = await Promise.all([
    viewer ? null : supabase.from("meal_plan").select("id, recipe_id, title, country, servings, recipes(title, servings, weeknight_tags, cook_min, total_min)")
      .eq("slot", "dinner").eq("day", day).order("position").order("updated_at"),
    viewer ? null : supabase.from("plan_settings").select("busy_weekdays, busy_on, dinner_time").maybeSingle(),
    viewer ? null : supabase.from("busy_days").select("busy").eq("day", day).maybeSingle(),
    supabase.from("recipes").select("title, origin_fact").is("dungeon_at", null).not("origin_fact", "is", null).limit(60),
    canEdit(me as Profile) ? supabase.from("meal_requests").select("id", { count: "exact", head: true }) : null,
  ]);
  if (plan?.error || facts.error) return null; // keep what's saved
  const s = settings?.data as { busy_weekdays: number[]; busy_on: boolean; dinner_time: string } | null | undefined;
  return {
    day,
    dinner: plan ? ((plan.data ?? []) as unknown as PlanRow[]).map((r): Dinner => ({
      id: r.id, recipeId: r.recipe_id, title: r.recipes && !r.country ? r.recipes.title : r.title,
      tags: r.recipes?.weeknight_tags ?? [], servings: r.servings ?? r.recipes?.servings ?? null,
      cookMin: r.recipes?.cook_min ?? r.recipes?.total_min ?? null,
    })) : null,
    busy: (busy?.data as { busy: boolean } | null | undefined)?.busy ?? !!(s?.busy_on && s.busy_weekdays.includes(weekdayOf(day))),
    requests: asks?.count ?? 0,
    dinnerTime: s ? String(s.dinner_time).slice(0, 5) : null,
    facts: ((facts.data ?? []) as { title: string; origin_fact: string }[]).map((f) => ({ title: f.title, fact: f.origin_fact })),
  };
}

function useOnline(): boolean {
  const [on, setOn] = useState(() => navigator.onLine);
  useEffect(() => {
    const set = () => setOn(navigator.onLine);
    window.addEventListener("online", set);
    window.addEventListener("offline", set);
    return () => {
      window.removeEventListener("online", set);
      window.removeEventListener("offline", set);
    };
  }, []);
  return on;
}

/** Today's plan from the book, kept up to date while the kitchen is open. */
function KitchenLoader({ me, onData }: { me: Profile; onData: (d: KitchenData) => void }) {
  const load = useCallback(async () => {
    const d = await fetchKitchen(me).catch(() => null);
    saveKitchen(me, d);
    if (d) onData(d);
  }, [me, onData]);
  useLive(me.role === "viewer" ? ["recipes"] : ["meal_plan", "busy_days", "plan_settings", "meal_requests"], `kitchen-${me.id}`, load);
  useEffect(() => sendSkip(me.id), [me.id]);
  return null;
}

export function Kitchen({ who, me, opening, onOpenBook, onOpenContents, go }: {
  who: Who;
  /** Set once the book has answered (before that, `who` is what's saved on this device) */
  me: Profile | null;
  /** The cover is opening: the book is already underneath */
  opening: boolean;
  onOpenBook: () => void;
  /** Opens the book at its Contents */
  onOpenContents: () => void;
  /** To another page */
  go: (to: string) => void;
}) {
  const online = useOnline();
  const [data, setData] = useState<KitchenData | null>(() => savedKitchen()?.data ?? null);
  const [skip, setSkipBox] = useState(() => skipsKitchen(who.id));
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  // Have the book ready for when the cover opens.
  useEffect(() => void import("../book/route").catch(() => undefined), []);

  const today = iso(now);
  const hour = now.getHours();
  const viewer = who.role === "viewer";
  const known = data?.day === today;
  const dinner = known ? data.dinner : null;
  const [pick] = useState(() => Math.random());
  const fact = data?.facts.length ? data.facts[Math.floor(pick * data.facts.length)] : null;
  const waiting = canEdit(who as Profile) ? (data?.requests ?? 0) : 0;
  const alert = useMemo(
    () => (known && !viewer ? headsUp({ nowMin: hour * 60 + now.getMinutes(), dinnerTime: data.dinnerTime, busy: data.busy, dinner: data.dinner ?? [] }) : null),
    [data, known, viewer, hour, now],
  );

  const skipBox = (dark: boolean) => (
    <label className={`tap mx-auto flex min-h-12 w-fit cursor-pointer items-center justify-center gap-3 rounded-xl px-2 text-left text-base leading-tight ${dark ? "text-paper" : "text-ink-soft"}`}>
      <input type="checkbox" className={`size-7 shrink-0 ${dark ? "accent-ink" : "accent-accent"}`} checked={skip}
        onChange={(e) => { setSkipBox(e.target.checked); void setSkip(who.id, e.target.checked); }} />
      Skip straight to the book next time
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 print:hidden" role="region" aria-label="Chef Moose's Kitchen" inert={opening}>
      {me && !opening && <KitchenLoader me={me} onData={setData} />}
      <div className={`absolute inset-0 overflow-y-auto bg-paper ${opening ? "kitchen-fade" : ""}`}>
        <div className="mx-auto flex min-h-full flex-col justify-center kitchen-wide:grid kitchen-wide:grid-cols-[minmax(15rem,38%)_1fr] kitchen-wide:justify-normal">
          {/* Who's here: the top on a phone, the terracotta panel sideways */}
          <div className="kitchen-wide:flex kitchen-wide:flex-col kitchen-wide:justify-center kitchen-wide:bg-accent kitchen-wide:py-4 kitchen-wide:pr-5 kitchen-wide:pl-[max(1.25rem,env(safe-area-inset-left))] kitchen-wide:text-center kitchen-wide:text-paper">
            <p className="pt-[max(0.75rem,env(safe-area-inset-top))] text-center font-display text-base font-semibold tracking-wide text-accent kitchen-wide:pt-0 kitchen-wide:text-paper/90">The Deschamps Kitchen</p>
            <div className="mx-auto flex max-w-2xl items-center justify-center gap-3 px-4 pt-1 sm:gap-6 kitchen-wide:flex-col kitchen-wide:gap-2 kitchen-wide:px-0">
              {/* A cream circle behind him on the terracotta, so his brown shows up */}
              <div className="relative shrink-0 kitchen-wide:before:absolute kitchen-wide:before:inset-x-0 kitchen-wide:before:top-[5%] kitchen-wide:before:aspect-square kitchen-wide:before:rounded-full kitchen-wide:before:bg-[#F6DFB8]">
                <DancingMoose mode="hello" className="relative h-[170px] w-auto sm:h-60 kitchen-wide:h-[min(40svh,20rem)] short:h-32!" />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-[1.9rem] leading-[1.1] font-semibold [overflow-wrap:anywhere] sm:text-5xl kitchen-wide:text-[clamp(1.6rem,3.4vw,3rem)]">{greeting(hour)}, {who.display_name}!</h1>
                <p className="mt-2 text-lg leading-snug text-ink-soft sm:text-2xl kitchen-wide:mt-1.5 kitchen-wide:text-xl kitchen-wide:text-paper/90 short:text-base!">{friendlyLine(hour, now.getDate())}</p>
              </div>
            </div>
            <div className="hidden kitchen-wide:mt-4 kitchen-wide:block short:mt-1">{skipBox(true)}</div>
          </div>

          <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:gap-4 kitchen-wide:max-w-3xl kitchen-wide:justify-center kitchen-wide:px-6 kitchen-wide:py-5 short:gap-2 short:py-3">
            {!online && (
              <p role="status" className="kitchen-offline rounded-xl bg-paper-deep p-3 font-semibold">📶 No internet just now. {dinner ? "Here's what was saved. " : ""}The book opens when you're back online.</p>
            )}
            {!viewer && <Tonight dinner={dinner} known={known} online={online} role={who.role} go={go} />}
            {waiting > 0 && (
              <button type="button" disabled={!online} onClick={() => go("/requests")} aria-label={`Requests: ${waiting} waiting`}
                className="tap flex min-h-14 w-full items-center justify-center gap-3 rounded-2xl border-2 border-[#2F7D4F]/50 bg-[#E3F2E7] px-4 text-xl font-bold text-[#1B4D2E] hover:bg-[#D8F3DC] disabled:opacity-50 short:min-h-12">
                <span aria-hidden>🙋</span> Requests
                <span className="grid h-8 min-w-8 place-items-center rounded-full bg-accent px-2 text-lg leading-none text-paper tabular-nums">{waiting}</span>
              </button>
            )}
            <div className="empty:hidden kitchen-wide:order-last">
              {alert ? (
                <p className="rounded-2xl border-2 border-[#EA6A1F]/40 bg-[#FFE9D6] px-4 py-2.5 text-lg leading-snug font-semibold text-[#6B2507]"><span aria-hidden>{alert.emoji} </span>{alert.text}</p>
              ) : fact ? (
                <p className="rounded-2xl bg-paper-deep/70 px-4 py-2.5 text-base leading-snug kitchen-wide:border kitchen-wide:border-rule kitchen-wide:text-lg short:text-base! short:py-2">
                  <strong className="font-display text-accent"><span aria-hidden>💡 </span>Did you know?</strong> {fact.fact} <span className="text-ink-soft">({fact.title})</span>
                </p>
              ) : null}
            </div>
            <div className={`grid gap-3 short:gap-2 ${viewer ? "kitchen-wide:grid-cols-2" : "grid-cols-3 kitchen-wide:grid-cols-2"}`}>
              <div className={`flex gap-2 ${viewer ? "" : "col-span-3 kitchen-wide:col-span-1"}`}>
              <button type="button" disabled={!online} onClick={onOpenBook}
                className="tap flex min-h-20 min-w-0 flex-1 items-center justify-center gap-3 rounded-2xl bg-ink px-3 font-display text-2xl leading-tight font-semibold text-paper shadow-lg hover:bg-[#42342b] disabled:opacity-50 kitchen-wide:min-h-28 short:min-h-16! short:text-xl">
                <span aria-hidden className="text-3xl leading-none">📖</span> Open the book
              </button>
              <button type="button" disabled={!online} onClick={onOpenContents}
                className="tap flex min-h-20 w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-ink bg-white px-1 text-base leading-tight font-bold text-ink hover:bg-paper-deep disabled:opacity-50 kitchen-wide:min-h-28 short:min-h-16!">
                <ContentsIcon className="size-7" /> Contents
              </button>
              </div>
              {!viewer && (
                <>
                  <Small icon={<WheelIcon className="size-8" />} label="What's for dinner?" disabled={!online} onClick={() => go("/spin")} />
                  <Small icon="🗓️" label="This week" disabled={!online} onClick={() => go("/plan")} />
                </>
              )}
              <Small icon="🌍" label="Spin the globe" wide={viewer} disabled={!online} onClick={() => go("/globe")} />
            </div>
            <div className="kitchen-wide:hidden">{skipBox(false)}</div>
          </div>
        </div>
      </div>
      {opening && <Cover />}
    </div>
  );
}

function Small({ icon, label, onClick, disabled, wide = false }: { icon: ReactNode; label: string; onClick: () => void; disabled: boolean; wide?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`tap flex min-h-24 items-center justify-center gap-1.5 rounded-2xl border-2 border-rule bg-white px-1.5 py-2 leading-tight font-bold text-ink hover:bg-paper-deep disabled:opacity-50 sm:text-lg kitchen-wide:min-h-28 kitchen-wide:gap-3 kitchen-wide:text-xl short:min-h-16! short:text-lg! ${wide ? "gap-3 text-xl" : "flex-col text-base kitchen-wide:flex-row"}`}>
      <span aria-hidden className="grid h-8 shrink-0 place-items-center text-3xl leading-none text-accent">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

function Tonight({ dinner, known, online, role, go }: {
  dinner: Dinner[] | null;
  /** False until today's plan has been read */
  known: boolean;
  online: boolean;
  role: Who["role"];
  go: (to: string) => void;
}) {
  const day = iso(new Date());
  const editor = canEdit({ role } as Profile);
  const choice = "min-h-14 flex-1 px-2.5 text-base leading-tight short:min-h-12";
  return (
    <section aria-label="Tonight" className="rounded-2xl border border-rule bg-white p-4 shadow-sm short:p-3">
      <p className="text-sm font-bold text-ink-soft">
        <span className="tracking-[0.15em] text-accent uppercase">Tonight</span> · {fromIso(day).toLocaleDateString(undefined, { weekday: "long" })}
      </p>
      {!known ? (
        <p className="flex min-h-14 items-center text-lg text-ink-soft" role="status">{online ? "Peeking at the plan…" : "Tonight's dinner isn't saved on this device."}</p>
      ) : dinner?.length ? (
        <ul className="divide-y divide-rule/70">
          {dinner.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-2 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="font-display text-xl leading-tight font-semibold [overflow-wrap:anywhere] sm:text-2xl">{d.title}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 empty:hidden">
                  {d.tags.length > 0 && <WeeknightBadges tags={d.tags} size="sm" />}
                  {d.recipeId && d.servings ? <span className="text-ink-soft">Serves {d.servings}</span> : null}
                </div>
              </div>
              {d.recipeId && (
                <button type="button" disabled={!online} onClick={() => go(`/cook/${d.recipeId}`)} aria-label={`Start cooking ${d.title}`}
                  className="btn-cook min-h-14 w-28 shrink-0 px-2 leading-tight disabled:opacity-50 sm:w-auto sm:px-5 short:min-h-12">Start cooking</button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <>
          <p className="mt-1 font-display text-2xl font-semibold">Nothing planned yet</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={!online} onClick={() => go(editor ? `/spin?for=${day}` : "/spin")} className={`btn-cook ${choice}`}><WheelIcon className="size-5 shrink-0" /> Spin the dinner wheel</button>
            {editor && <button type="button" disabled={!online} onClick={() => go("/plan")} className={`btn-ghost ${choice}`}>Plan this week</button>}
            {role === "kid" && <button type="button" disabled={!online} onClick={() => go("/plan?ask=1")} className={`btn-ghost ${choice}`}>🙋 Request a dinner</button>}
          </div>
        </>
      )}
    </section>
  );
}

/** The book's cover, swinging open from its spine. */
function Cover() {
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden [perspective:1600px]">
      <div className="kitchen-cover grid h-full w-full place-items-center bg-accent shadow-2xl">
        <div className="absolute inset-4 rounded-2xl border-4 border-[#E3B04B]/70 sm:inset-8" />
        <div className="text-center text-paper">
          <div className="mx-auto grid size-52 place-items-center rounded-full bg-[#F6DFB8]"><DancingMoose mode="hello" className="h-44 w-auto" /></div>
          <p className="mt-2 font-display text-4xl font-semibold">Family Recipe Book</p>
        </div>
      </div>
    </div>
  );
}
