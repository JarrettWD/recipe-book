import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, isOwner, useAuth } from "../../lib/auth";
import { copyText } from "../../lib/copyText";
import type { Profile } from "../../lib/types";
import { RatingsProvider } from "../ratings/RatingsProvider";
import { AllergyGaps, AllergyWarning, useVerdicts, WhoLikes } from "../tastes/TasteBits";
import { buildList } from "./shopping";
import { changeDish, planMeal, useLive, type Dish, type PlanRecipe } from "./api";
import { addDays, dayLabel, fromIso, iso, nightLabel, wantedNight, weekDays, weekFrom, weekLabel, weekName, weekSub } from "./week";
import { NightChips, NightSheet } from "./NightPicker";
import { Sheet } from "./Sheet";
import { LeftoversSheet, type LeftoverOf } from "../moose/Leftovers";
import { countryByCode, flagOf } from "../passport/countries";
import { QuizSheet } from "../globe/Quiz";
import { hasWeeknight, WeeknightBadges, WeeknightFilter } from "../../components/Weeknight";
import type { WeeknightTag } from "../../lib/weeknight";
import { pairsForPlan, sidesFor, type PlanPair } from "../pairings/plan";
import { isTyped, REQUEST_COLS, Requests, requestText, type RequestRow } from "./Requests";
import { WishList } from "./WishList";
import { BusySheet, niceTime, ReminderPhone, useBusyNights } from "./busy";

/*
 * "This week": dinner for each day, Monday to Sunday, with arrows (or a swipe) for other weeks.
 * - A day can have several dishes (main, sides, dessert), each with its own servings, in any order.
 * - Owner/Editor: add dishes from a recipe, the wheel, or a typed meal ("Takeout"), set how many each
 *   serves, reorder or remove them, make the shopping list, and plan or turn down the kids' requests.
 * - Owner: the private calendar link (Google Calendar). Everyone here: Print (a plain Mon–Sun table).
 * - Kid: sees the plan, asks for recipes ("Request this!") and takes their requests back.
 * - A request can say which night (NightPicker.tsx). Kids can change it until the request is planned.
 * - Kids, Owner and Editors can also ask for a dish that isn't in the book, by typing it. Those show "(not in the
 *   book yet)" and stay on the "Not in the book yet" wish list (WishList.tsx) until there's a recipe for them.
 * - Owner/Editor: "Add sides?" under a planned recipe offers what's linked in its "Goes well with" (one tap).
 * - Country nights (from Spin the globe) show a badge and "Quiz time!" (3 checked questions for the table).
 * - Busy nights (⚽, busy.tsx): the picker puts ⚡ Quick and 🍲 Slow cooker recipes first on those days;
 *   🍲 dishes show when to start them, and the chosen people get a morning reminder.
 * - Viewer: not here (the menu hides it and the database refuses).
 * Changes from other phones show up straight away.
 */


type PlanRow = { id: string; day: string; position: number; recipe_id: string | null; title: string; servings: number | null; country: string | null; recipes: PlanRecipe | null };
/** "🌍 Peru night: Lomo saltado" -> "Lomo saltado" (what's left after the night's name). */
const afterNight = (title: string) => title.replace(/^🌍\s*[^:]*night:?\s*/u, "");
export type PickRecipe = PlanRecipe & { variation_name: string | null; chapters: { name: string; colour: string } | null };

const TYPED = ["Takeout", "Leftovers", "Out with friends", "Eating out", "Pizza night", "Clean out the fridge"];
const SWIPE_PX = 60;

export function Component() {
  const { profile } = useAuth();
  if (!profile || profile.role === "viewer") return <Navigate to="/book" replace />;
  return (
    <RatingsProvider>
      <Planner me={profile} />
    </RatingsProvider>
  );
}

const RECIPE_COLS = "id, title, servings, ingredients, weeknight_tags, cook_min, total_min";

function Planner({ me }: { me: Profile }) {
  const editor = canEdit(me);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const week = weekFrom(params.get("week"));
  const days = weekDays(week);
  const today = iso(new Date());
  // "Request a dinner" on the welcome screen comes here with ?ask=1: open the asking sheet.
  const ask = params.get("ask") === "1";
  useEffect(() => {
    if (!ask) return;
    setPicking({ request: true });
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);

  /** Each day's dishes, in order */
  const [plan, setPlan] = useState<Record<string, PlanRow[]> | null>(null);
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ day: string; replace?: PlanRow } | { request: true } | null>(null);
  /** Asking for a recipe, or changing a waiting request: "Which night?" */
  const [night, setNight] = useState<{ recipe: PickRecipe } | { change: RequestRow } | null>(null);
  const [quiz, setQuiz] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [calendar, setCalendar] = useState(false);
  const [leftovers, setLeftovers] = useState<{ of: LeftoverOf } | null>(null);
  const [busySheet, setBusySheet] = useState(false);
  const busy = useBusyNights(me, week);
  /** "Goes well with" links, for the "Add sides?" chips */
  const [pairs, setPairs] = useState<PlanPair[]>([]);
  const [addingSide, setAddingSide] = useState<string | null>(null);

  // Saves still on their way: a reload meanwhile would show an older number, so it waits for them.
  const pending = useRef(0);
  const load = useCallback(async () => {
    if (pending.current > 0) return;
    const [p, r, s] = await Promise.all([
      supabase
        .from("meal_plan")
        .select(`id, day, position, recipe_id, title, servings, country, recipes(${RECIPE_COLS})`)
        .eq("slot", "dinner")
        .gte("day", addDays(week, -1))
        .lte("day", addDays(week, 6))
        .order("position")
        .order("updated_at"),
      supabase.from("meal_requests").select(REQUEST_COLS).eq("requested_by", me.id).order("created_at"),
      editor ? pairsForPlan(RECIPE_COLS) : null,
    ]);
    if (p.error || r.error) return setError((p.error ?? r.error)!.message);
    if (pending.current > 0) return;
    setError(null);
    const byDay: Record<string, PlanRow[]> = {};
    for (const row of (p.data ?? []) as unknown as PlanRow[]) (byDay[row.day] ??= []).push(row);
    setPlan(byDay);
    setRequests((r.data ?? []) as unknown as RequestRow[]);
    if (s) setPairs(s);
  }, [week, editor, me.id]);
  useLive(["meal_plan", "meal_requests"], `plan-${week}`, load);

  const say = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 5000);
  };
  const check = (res: { error: { message: string } | null }, what: string) => {
    if (res.error) say(`Couldn't ${what}: ${res.error.message}`);
    return !res.error;
  };
  /** Runs saves with reloads held back, then reloads once. */
  async function saving(fn: () => Promise<void>) {
    pending.current++;
    try {
      await fn();
    } finally {
      pending.current--;
    }
    if (pending.current === 0) await load();
  }

  async function put(day: string, dish: Dish, replace?: PlanRow) {
    await saving(async () => {
      check(replace ? await changeDish(replace.id, dish) : await planMeal(me, day, dish), "plan that");
    });
  }
  async function addSide(day: string, key: string, dish: Dish) {
    if (addingSide) return;
    setAddingSide(key);
    await put(day, dish);
    setAddingSide(null);
  }
  async function setServings(row: PlanRow, n: number) {
    setPlan((p) => (p ? { ...p, [row.day]: p[row.day].map((x) => (x.id === row.id ? { ...x, servings: n } : x)) } : p));
    await saving(async () => {
      check(await supabase.from("meal_plan").update({ servings: n }).eq("id", row.id), "change the servings");
    });
  }
  async function removeDish(row: PlanRow) {
    setPlan((p) => (p ? { ...p, [row.day]: p[row.day].filter((x) => x.id !== row.id) } : p));
    await saving(async () => {
      check(await supabase.from("meal_plan").delete().eq("id", row.id), "remove that dish");
    });
  }
  /** Moves a dish up (-1) or down (+1) within its day, and saves the new order. */
  async function move(row: PlanRow, by: -1 | 1) {
    const list = [...(plan?.[row.day] ?? [])];
    const i = list.findIndex((x) => x.id === row.id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    const renumbered = list.map((x, k) => ({ ...x, position: k }));
    setPlan((p) => (p ? { ...p, [row.day]: renumbered } : p));
    await saving(async () => {
      const before = new Map((plan?.[row.day] ?? []).map((x) => [x.id, x.position]));
      const changed = renumbered.filter((x) => before.get(x.id) !== x.position);
      const results = await Promise.all(changed.map((x) => supabase.from("meal_plan").update({ position: x.position }).eq("id", x.id)));
      const bad = results.find((r) => r.error);
      if (bad) check(bad, "change the order");
    });
  }
  async function dropRequest(req: RequestRow) {
    if (check(await supabase.from("meal_requests").delete().eq("id", req.id), "remove that request")) await load();
  }
  async function request(recipe: PickRecipe, day: string | null) {
    const res = await supabase.from("meal_requests").insert({ recipe_id: recipe.id, wanted_day: day, requested_by: me.id, household_id: me.household_id });
    if (res.error?.code === "23505") return say(`You've already asked for ${recipe.title}.`);
    if (check(res, "send that request")) {
      say(`Asked for ${recipe.title}${day ? ` for ${nightLabel(day)}` : ""}!`);
      await load();
    }
  }
  async function changeNight(req: RequestRow, day: string | null) {
    const res = await supabase.rpc("set_request_day", { p_request: req.id, p_day: day });
    if (!check(res, "change the night")) return;
    say(res.data ? (day ? `Changed to ${nightLabel(day)}.` : "Changed to any night.") : "That one isn't waiting any more, so its night can't change.");
    await load();
  }
  /** A typed dish that isn't in the book. */
  async function requestTyped(dish: string, note: string, day: string | null) {
    const name = dish.replace(/\s+/g, " ").trim();
    const res = await supabase.from("meal_requests").insert({ dish: name, note: note.trim() || null, wanted_day: day, requested_by: me.id, household_id: me.household_id });
    if (res.error?.code === "23505") return say(`You've already asked for ${name}.`);
    if (check(res, "send that request")) {
      say(editor ? `${name} is on the requests and the wish list.` : `Asked for ${name}${day ? ` for ${nightLabel(day)}` : ""}! A grown-up will see it.`);
      await load();
    }
  }
  async function makeList() {
    if (!plan) return;
    setMaking(true);
    const res = await buildList(week, days.flatMap((d) => plan[d] ?? []).map((r) => ({ servings: r.servings, recipe: r.recipes })));
    setMaking(false);
    if (res.error) return say(`Couldn't make the list: ${res.error}`);
    navigate(`/list?week=${week}`);
  }

  // Swipe left/right for the next/previous week.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const goWeek = (n: number) => setParams({ week: addDays(week, 7 * n) }, { replace: true });

  const recipesPlanned = plan ? days.flatMap((d) => plan[d] ?? []).filter((r) => r.recipes).length : 0;
  const mine = requests;

  return (
    <>
      <div
        className="mx-auto w-full max-w-5xl px-3 py-4 sm:px-6 sm:py-6 print:hidden"
        onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
        onTouchEnd={(e) => {
          const s = touch.current;
          touch.current = null;
          if (!s || (e.target as HTMLElement).closest("input, textarea, dialog")) return;
          const dx = e.changedTouches[0].clientX - s.x;
          const dy = e.changedTouches[0].clientY - s.y;
          if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) goWeek(dx < 0 ? 1 : -1);
        }}
      >
        {/* Which week */}
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => goWeek(-1)} aria-label="Previous week" className="tap grid size-12 shrink-0 place-items-center rounded-full border border-rule bg-paper text-2xl hover:bg-paper-deep">
            ‹
          </button>
          <div className="min-w-0 flex-1 text-center">
            <h2 className="truncate font-display text-3xl font-semibold sm:text-4xl">{weekName(week)}</h2>
            <p className="text-ink-soft">{weekSub(week)}</p>
          </div>
          <button type="button" onClick={() => goWeek(1)} aria-label="Next week" className="tap grid size-12 shrink-0 place-items-center rounded-full border border-rule bg-paper text-2xl hover:bg-paper-deep">
            ›
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          {week !== weekFrom(null) && (
            <button type="button" className="btn-ghost h-12" onClick={() => setParams({}, { replace: true })}>Back to this week</button>
          )}
          {editor ? (
            <button type="button" className="btn-primary h-12 text-lg" disabled={!plan || making} onClick={() => void makeList()}
              title={recipesPlanned ? undefined : "Plan some recipes first, or add your own items on the list"}>
              🛒 {making ? "Making the list…" : "Make shopping list"}
            </button>
          ) : (
            <Link to={`/list?week=${week}`} className="btn-primary h-12 text-lg">🛒 Shopping list</Link>
          )}
          {editor && <Link to={`/list?week=${week}`} className="btn-ghost h-12">Open the list</Link>}
          <Link to="/ideas" className="btn-ghost h-12">✨ Try something new</Link>
          <button type="button" className="btn-ghost h-12" onClick={() => setLeftovers({ of: null })}>💡 Leftover ideas</button>
          <button type="button" className="btn-ghost h-12" disabled={!plan} onClick={() => window.print()}>🖨️ Print</button>
          {editor && (
            <button type="button" className="btn-ghost h-12" disabled={!busy.settings} onClick={() => setBusySheet(true)}>⚽ Busy nights</button>
          )}
          {isOwner(me) && <button type="button" className="btn-ghost h-12" onClick={() => setCalendar(true)}>📅 Calendar link</button>}
          <button type="button" className={`btn-ghost h-12 ${editor ? "" : "text-lg"}`} onClick={() => setPicking({ request: true })}>🙋 Request a dinner</button>
        </div>

        {error && <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">Couldn't load the plan: {error}</p>}

        {/* On the slow-cooker reminder list, but this phone isn't set up */}
        {busy.settings?.remind_profiles.includes(me.id) && (
          <ReminderPhone hideWhenOn intro="🍲 You're on the slow-cooker reminder list." />
        )}

        {editor && <Requests me={me} days={days} say={say} onPlanned={() => void load()} />}
        {!editor && mine.length > 0 && (
          <Card title="You asked for" className="border-[#2F7D4F]/40 bg-[#E3F2E7]/60">
            <ul className="divide-y divide-rule/70">
              {mine.map((req) => (
                <li key={req.id} className="flex flex-wrap items-center gap-2 py-3">
                  <div className="w-full min-w-0 text-lg sm:w-auto sm:flex-1">
                    <p className="break-words"><span className="font-semibold">{isTyped(req) ? req.dish : requestText(req).replace(/^./, (c) => c.toUpperCase())}</span>{isTyped(req) && <span className="text-ink-soft"> (not in the book yet)</span>}</p>
                    {req.note && <p className="text-base break-words text-ink-soft">“{req.note}”</p>}
                  </div>
                  <button type="button" className="btn-ghost h-14 flex-1 bg-white text-lg whitespace-nowrap sm:flex-none" onClick={() => setNight({ change: req })}
                    aria-label={`${wantedNight(req.wanted_day) ? `For ${dayLabel(req.wanted_day!, "long")}` : "Any night"}. Change the night`}>
                    📅 {wantedNight(req.wanted_day) ? nightLabel(req.wanted_day!) : "Any night"} <span className="text-base text-accent underline underline-offset-2">Change</span>
                  </button>
                  <button type="button" className="btn-ghost h-14" onClick={() => void dropRequest(req)}>Take back</button>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {editor && <WishList />}

        {!plan && !error && <p className="mt-6 text-center text-ink-soft" role="status">Loading the week…</p>}
        {plan && (
          <ul className="mt-4 grid gap-3 md:grid-cols-2">
            {days.map((day) => {
              const dishes = plan[day] ?? [];
              // Recipes cooked the day before: maybe there are leftovers.
              const yesterday = (plan[addDays(day, -1)] ?? []).filter((d) => d.recipes);
              return (
                <li key={day} className={`rounded-2xl border bg-white/55 p-3 sm:p-4 ${day === today ? "border-accent border-2" : "border-rule"}`}>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-xl font-semibold">{dayLabel(day, "long")}</h3>
                    {day === today && <span className="rounded-full bg-accent px-2.5 py-0.5 text-sm font-semibold text-paper">Today</span>}
                    {editor ? (
                      <button type="button" aria-pressed={busy.isBusy(day)} disabled={!busy.settings}
                        aria-label={busy.isBusy(day) ? `${dayLabel(day, "long")} is a busy night. Tap to make it a normal night.` : `Mark ${dayLabel(day, "long")} as a busy night`}
                        onClick={async () => { const err = await busy.toggleDay(day); if (err) say(`Couldn't change that day: ${err}`); }}
                        className={`tap ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 px-3.5 text-base font-bold ${
                          busy.isBusy(day) ? "border-[#2F7D4F] bg-[#D8F3DC] text-[#1B4D2E]" : "border-dashed border-rule text-ink-soft hover:bg-paper-deep"
                        }`}>
                        <span aria-hidden>⚽</span>{busy.isBusy(day) ? "Busy night" : "Busy?"}
                      </button>
                    ) : (
                      busy.isBusy(day) && (
                        <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border-2 border-[#2F7D4F] bg-[#D8F3DC] px-3 py-0.5 text-base font-bold text-[#1B4D2E]">
                          <span aria-hidden>⚽</span>Busy night
                        </span>
                      )
                    )}
                  </div>
                  {yesterday.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      {yesterday.map((d) => (
                        <button key={d.id} type="button" onClick={() => setLeftovers({ of: { recipe: { id: d.recipes!.id, title: d.recipes!.title } } })}
                          className="tap inline-flex min-h-12 items-center gap-1 rounded-full border border-[#C9A227]/60 bg-[#FFF3C4] px-4 text-left text-base font-semibold hover:bg-[#FFE89A]">
                          Leftovers from {d.recipes!.title}? <span aria-hidden>💡</span> ideas
                        </button>
                      ))}
                    </div>
                  )}
                  {dishes.length > 0 && (
                    <ol className="mt-1 divide-y divide-rule/70">
                      {dishes.map((row, k) => (
                        <DishCard key={row.id} row={row} editor={editor} first={k === 0} last={k === dishes.length - 1} dinner={busy.settings?.dinner_time}
                          sides={editor ? sidesFor(row, k, dishes, pairs) : []}
                          addingSide={addingSide}
                          onSide={(key, dish) => void addSide(day, key, dish)}
                          onServings={(n) => void setServings(row, n)}
                          onChange={() => setPicking({ day, replace: row })}
                          onRemove={() => void removeDish(row)}
                          onQuiz={() => row.country && setQuiz(row.country)}
                          onMove={(by) => void move(row, by)}
                          onLeftovers={() => setLeftovers({ of: row.recipes ? { recipe: { id: row.recipes.id, title: row.recipes.title } } : { text: row.title } })} />
                      ))}
                    </ol>
                  )}
                  {editor ? (
                    <button type="button" onClick={() => setPicking({ day })}
                      className={`tap mt-2 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-rule text-lg font-semibold text-ink-soft hover:border-accent hover:text-accent ${dishes.length ? "h-12" : "h-16"}`}>
                      <span aria-hidden className="text-2xl">＋</span> {dishes.length ? "Add a dish" : "Plan dinner"}
                    </button>
                  ) : (
                    !dishes.length && <p className="mt-2 text-ink-soft">Nothing planned yet.</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-4 text-center text-sm text-ink-soft">Swipe sideways or use the arrows for other weeks.</p>

        {picking && (
          <PlanPicker
            heading={"day" in picking ? (picking.replace ? `Instead of ${picking.replace.title}` : `Dinner on ${dayLabel(picking.day)}`) : "Request a dinner"}
            mode={"day" in picking ? "plan" : "request"}
            busy={"day" in picking && busy.isBusy(picking.day)}
            onRecipe={(r) => {
              setPicking(null);
              if ("day" in picking) void put(picking.day, { recipe: r }, picking.replace);
              else setNight({ recipe: r });
            }}
            onText={(title) => {
              setPicking(null);
              if ("day" in picking) void put(picking.day, { title }, picking.replace);
            }}
            onAsk={(dish, note, day) => {
              setPicking(null);
              void requestTyped(dish, note, day);
            }}
            onSpin={() => "day" in picking && navigate(`/spin?for=${picking.day}${picking.replace ? `&replace=${picking.replace.id}` : ""}`)}
            onClose={() => setPicking(null)}
          />
        )}
        {night && (
          <NightSheet
            heading={"recipe" in night ? night.recipe.title : requestText(night.change).replace(/^./, (c) => c.toUpperCase())}
            start={"change" in night ? wantedNight(night.change.wanted_day) : null}
            action={"recipe" in night ? "🙋 Ask for it!" : "Save"}
            onDone={(day) => {
              setNight(null);
              if ("recipe" in night) void request(night.recipe, day);
              else void changeNight(night.change, day);
            }}
            onClose={() => setNight(null)}
          />
        )}
        {calendar && <CalendarLink onClose={() => setCalendar(false)} />}
        {busySheet && busy.settings && (
          <BusySheet me={me} settings={busy.settings} onSave={busy.saveSettings} onClose={() => setBusySheet(false)} />
        )}
        {quiz && <QuizSheet country={quiz} onClose={() => setQuiz(null)} />}
        {leftovers && <LeftoversSheet of={leftovers.of} week={week} onClose={() => setLeftovers(null)} onPlanned={() => void load()} />}
        {toast && (
          <div role="status" className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-md rounded-xl bg-ink px-4 py-3 text-paper shadow-lg">
            {toast}
          </div>
        )}
      </div>

      {/* Printed: a plain Monday–Sunday table */}
      {plan && <PrintedPlan week={week} days={days} plan={plan} />}
    </>
  );
}

function PrintedPlan({ week, days, plan }: { week: string; days: string[]; plan: Record<string, PlanRow[]> }) {
  return (
    <div className="hidden text-black print:block">
      <h1 className="text-[18pt] font-bold">Meal plan · {weekLabel(week)} {fromIso(addDays(week, 6)).getFullYear()}</h1>
      <table className="mt-3 w-full border-collapse text-[12pt]">
        <tbody>
          {days.map((day) => {
            const dishes = plan[day] ?? [];
            return (
              <tr key={day} className="break-inside-avoid border-y border-black">
                <th scope="row" className="w-[28%] py-2.5 pr-3 text-left align-top font-bold">{dayLabel(day, "long")}</th>
                <td className="py-2.5 align-top">
                  {dishes.length ? (
                    dishes.map((d) => (
                      <div key={d.id}>
                        {d.title}
                        {d.recipes && (d.servings ?? d.recipes.servings) ? <span className="text-[10pt]"> (serves {d.servings ?? d.recipes.servings})</span> : null}
                      </div>
                    ))
                  ) : (
                    <span>—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Owner only: the private calendar link (Google Calendar → Other calendars → + → From URL). */
function CalendarLink({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const linkId = useId();

  async function fetchLink(reset: boolean) {
    setBusy(true);
    setError(null);
    const { data, error } = await supabase.rpc("calendar_link", { reset });
    setBusy(false);
    if (error) return setError(error.message);
    setToken(data as string);
    setCopied(false);
    setConfirming(false);
  }
  useEffect(() => {
    void fetchLink(false);
  }, []);

  const url = token ? calendarUrl(token) : "";

  return (
    <Sheet heading="Calendar link" onClose={onClose}>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <p>
          Puts the meal plan into Google Calendar (or any calendar app): each day becomes an all-day event like
          “Dinner: Beef Stew + Garlic bread”, from 2 weeks ago to 8 weeks ahead.
        </p>
        <p className="mt-2 rounded-xl bg-[#FDF3DC] p-3 text-[#7A4E08]">
          <strong>Keep it private.</strong> Anyone with this link can see the meal plan (nothing else). If it gets out, reset it.
        </p>
        <label htmlFor={linkId} className="label mt-4">The link</label>
        <input id={linkId} readOnly className="field h-12 font-mono text-sm" value={busy && !token ? "Getting the link…" : url} onFocus={(e) => e.currentTarget.select()} />
        {error && <p role="alert" className="mt-2 rounded-lg bg-accent/10 p-2 text-accent">Couldn't get the link: {error}</p>}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <button type="button" className="btn-primary h-14 text-lg" disabled={!token || busy}
            onClick={async () => {
              await copyText(url);
              setCopied(true);
            }}>
            {copied ? "Copied ✓" : "Copy link"}
          </button>
          {!confirming ? (
            <button type="button" className="btn-ghost h-14 text-lg" disabled={!token || busy} onClick={() => setConfirming(true)}>Reset link…</button>
          ) : (
            <div className="rounded-xl border-2 border-accent p-2 sm:col-span-2">
              <p className="font-semibold">Reset the link? The old one stops working, and everyone will need the new one.</p>
              <div className="mt-2 flex gap-2">
                <button type="button" className="btn-primary h-12 flex-1" disabled={busy} onClick={() => void fetchLink(true)}>Yes, reset it</button>
                <button type="button" className="btn-ghost h-12 flex-1" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
        <p className="mt-4 text-sm text-ink-soft">
          In Google Calendar on a computer: <strong>Other calendars → + → From URL</strong>, paste the link, then <strong>Add calendar</strong>.
          Google checks for changes a few times a day, so updates can take a while to show.
        </p>
      </div>
    </Sheet>
  );
}

const calendarUrl = (token: string) =>
  `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/meal-calendar/family-meals.ics?token=${token}`;

function Card({ title, className = "", children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={`mt-4 rounded-2xl border p-3 sm:p-4 ${className}`}>
      <h3 className="font-display text-xl font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function DishCard({ row, editor, first, last, onServings, onChange, onRemove, onMove, onLeftovers, onQuiz, dinner, sides, addingSide, onSide }: {
  row: PlanRow;
  /** "Add sides?": what's linked to this recipe and not on this day yet */
  sides: { key: string; title: string; dish: Dish }[];
  addingSide: string | null;
  onSide: (key: string, dish: Dish) => void;
  onQuiz: () => void;
  editor: boolean;
  first: boolean;
  last: boolean;
  onServings: (n: number) => void;
  onChange: () => void;
  onRemove: () => void;
  onMove: (by: -1 | 1) => void;
  onLeftovers: () => void;
  /** Dinner time ("17:30"), for when to start a 🍲 dish */
  dinner?: string;
}) {
  const r = row.recipes;
  const cookFor = r?.weeknight_tags?.includes("slow_cooker") ? (r.cook_min ?? r.total_min ?? null) : null;
  const small = "tap grid size-12 shrink-0 place-items-center rounded-xl border border-rule bg-paper text-xl hover:bg-paper-deep disabled:opacity-30";
  const c = countryByCode(row.country);
  const textTitle = c ? afterNight(row.title) : row.title;
  return (
    <li className="py-2">
      {c && (
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border-2 border-[#FFD23F] bg-[#7B2CBF] px-3 text-base font-bold text-white">
            <span aria-hidden>{flagOf(c.code)}</span> {c.name} night
          </span>
          <button type="button" onClick={onQuiz}
            className="tap inline-flex min-h-12 items-center gap-1 rounded-full border-[3px] border-[#FFE08A] bg-[#D62839] px-4 text-base font-bold text-white shadow-[0_3px_0_#8E1520] active:translate-y-0.5">
            🎤 Quiz time!
          </button>
        </div>
      )}
      {r ? (
        <Link to={`/book/${r.id}`} className="inline-flex min-h-11 items-center text-xl font-semibold text-accent underline decoration-2 underline-offset-4">
          {r.title}
        </Link>
      ) : (
        (!c || textTitle) && (
          <p className="flex min-h-11 items-center text-xl font-semibold">
            <span aria-hidden className="mr-2">🍽️</span>
            {textTitle}
          </p>
        )
      )}
      {r?.weeknight_tags?.length ? <div className="mb-1"><WeeknightBadges tags={r.weeknight_tags} /></div> : null}
      {r && cookFor && dinner && (
        <p className="mb-1 rounded-lg bg-[#FFE9D6] px-3 py-1.5 text-base font-semibold text-[#6B2507]">
          🍲 Start it by {startBy(dinner, cookFor)} to eat at {niceTime(dinner)}
        </p>
      )}
      {r && (r.servings ? (
        editor ? (
          <div className="mt-1 flex items-center gap-2">
            <button type="button" aria-label={`Fewer servings of ${r.title}`} disabled={(row.servings ?? r.servings) <= 1}
              onClick={() => onServings(Math.max(1, (row.servings ?? r.servings!) - 1))}
              className="tap grid size-12 place-items-center rounded-full border border-rule bg-paper text-2xl font-semibold hover:bg-paper-deep disabled:opacity-40">−</button>
            <p className="min-w-28 text-center text-lg" aria-live="polite">Serves <strong>{row.servings ?? r.servings}</strong></p>
            <button type="button" aria-label={`More servings of ${r.title}`} disabled={(row.servings ?? r.servings) >= 99}
              onClick={() => onServings(Math.min(99, (row.servings ?? r.servings!) + 1))}
              className="tap grid size-12 place-items-center rounded-full border border-rule bg-paper text-2xl font-semibold hover:bg-paper-deep disabled:opacity-40">+</button>
            {row.servings && row.servings !== r.servings && <span className="text-sm text-ink-soft">(recipe: {r.servings})</span>}
          </div>
        ) : (
          <p className="text-ink-soft">Serves {row.servings ?? r.servings}</p>
        )
      ) : (
        <p className="text-sm text-ink-soft">The recipe doesn't say how many it serves, so the list uses its amounts as written.</p>
      ))}
      {r && <AllergyWarning recipe={r} className="mt-2" />}
      {r && (
        <div className="mt-2">
          <WhoLikes recipe={r} compact />
        </div>
      )}
      {sides.length > 0 && (
        <div className="mt-2 rounded-xl bg-[#E3F2E7]/70 p-2" role="group" aria-label={`Add sides to ${row.title}?`}>
          <p className="px-1 font-semibold">Add sides?</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {sides.map((s) => (
              <button key={s.key} type="button" disabled={addingSide !== null} onClick={() => onSide(s.key, s.dish)} aria-label={`Add ${s.title} to this day`}
                className="tap inline-flex min-h-12 items-center gap-1.5 rounded-3xl border-2 border-[#2F7D4F]/50 bg-white px-4 py-2 text-left text-base leading-tight font-semibold hover:bg-[#D8F3DC] disabled:opacity-60">
                <span aria-hidden>＋</span> {s.title}
              </button>
            ))}
          </div>
        </div>
      )}
      <button type="button" onClick={onLeftovers} aria-label={`Leftover ideas for ${row.title}`}
        className="tap mt-2 inline-flex min-h-12 items-center gap-1 rounded-full border border-[#C9A227]/60 bg-[#FFF3C4] px-4 text-base font-semibold hover:bg-[#FFE89A]">
        <span aria-hidden>💡</span> Leftover ideas
      </button>
      {editor && (
        <div className="mt-2 flex gap-2">
          {!(first && last) && (
            <>
              <button type="button" className={small} disabled={first} onClick={() => onMove(-1)} aria-label={`Move ${row.title} up`} title="Move up">↑</button>
              <button type="button" className={small} disabled={last} onClick={() => onMove(1)} aria-label={`Move ${row.title} down`} title="Move down">↓</button>
            </>
          )}
          <button type="button" className="btn-ghost h-12 flex-1" onClick={onChange} aria-label={`Change ${row.title}`}>Change</button>
          <button type="button" className="btn-ghost h-12 flex-1" onClick={onRemove} aria-label={`Remove ${row.title}`}>Remove</button>
        </div>
      )}
    </li>
  );
}

/** Dinner at "17:30", 480 minutes to cook -> "9:30 am" */
function startBy(dinner: string, cookMin: number): string {
  const [h, m] = dinner.split(":").map(Number);
  const start = (((h * 60 + (m || 0) - cookMin) % 1440) + 1440) % 1440;
  return niceTime(`${Math.floor(start / 60)}:${start % 60}`);
}

let recipeCache: PickRecipe[] | null = null;

function PlanPicker({ heading, mode, busy = false, onRecipe, onText, onAsk, onSpin, onClose }: {
  heading: string;
  mode: "plan" | "request";
  /** A ⚽ busy night: ⚡ Quick and 🍲 Slow cooker recipes first */
  busy?: boolean;
  onRecipe: (r: PickRecipe) => void;
  onText: (title: string) => void;
  /** Ask mode: a typed dish that isn't in the book, with a note and the night (null: any) */
  onAsk: (dish: string, note: string, day: string | null) => void;
  onSpin: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"recipe" | "type">("recipe");
  const [recipes, setRecipes] = useState<PickRecipe[] | null>(recipeCache);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [typed, setTyped] = useState("");
  const [weeknight, setWeeknight] = useState<WeeknightTag | null>(null);
  const searchId = useId();
  const typedId = useId();
  const noteId = useId();
  const [note, setNote] = useState("");
  const [day, setDay] = useState<string | null>(null);

  useEffect(() => {
    supabase
      .from("recipes")
      .select(`${RECIPE_COLS}, variation_name, chapters(name, colour)`)
      .is("dungeon_at", null)
      .order("title")
      .then(({ data, error }) => {
        if (error) return setError(error.message);
        recipeCache = (data ?? []) as unknown as PickRecipe[];
        setRecipes(recipeCache);
      });
  }, []);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const found = (recipes ?? []).filter((r) => {
      const hay = `${r.title} ${r.variation_name ?? ""} ${r.chapters?.name ?? ""} ${r.ingredients.map((i) => i.item).join(" ")}`.toLowerCase();
      return words.every((w) => hay.includes(w)) && hasWeeknight(r.weeknight_tags, weeknight);
    });
    if (!busy) return found;
    // Busy night: quick or slow-cooker recipes first (still A to Z within each group).
    const easy = (r: PickRecipe) => (r.weeknight_tags ?? []).some((t) => t === "quick" || t === "slow_cooker");
    return [...found.filter(easy), ...found.filter((r) => !easy(r))];
  }, [recipes, q, weeknight, busy]);
  const easyCount = busy ? shown.filter((r) => (r.weeknight_tags ?? []).some((t) => t === "quick" || t === "slow_cooker")).length : 0;

  function submitTyped(e: FormEvent) {
    e.preventDefault();
    if (typed.trim()) (mode === "plan" ? onText(typed) : onAsk(typed, note, day));
  }
  /** Asking for something that's in the book after all? Offer that recipe. */
  const inBook = useMemo(() => {
    const words = typed.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.map((w) => w.replace(/s$/, "")) ?? [];
    if (mode !== "request" || !words.length) return [];
    return (recipes ?? []).filter((r) => words.every((w) => r.title.toLowerCase().includes(w))).slice(0, 3);
  }, [typed, recipes, mode]);

  const tabBtn = (key: typeof tab, label: string) => (
    <button type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
      className={`tap flex-1 rounded-xl border-2 px-3 text-base font-semibold ${tab === key ? "border-accent bg-accent text-paper" : "border-rule bg-white/70 hover:bg-paper-deep"}`}>
      {label}
    </button>
  );

  return (
    <Sheet heading={heading} onClose={onClose}>
      {mode === "plan" && (
        <div className="flex shrink-0 gap-2 border-b border-rule px-3 py-3" role="tablist" aria-label="How to choose">
          {tabBtn("recipe", "📖 A recipe")}
          <button type="button" onClick={onSpin} className="tap flex-1 rounded-xl border-2 border-[#FFB703] bg-[#FFF7D6] px-3 text-base font-semibold hover:bg-[#FFEFB0]">
            🎡 Spin the wheel
          </button>
          {tabBtn("type", "✏️ Type a meal")}
        </div>
      )}
      {mode === "request" && (
        <div className="flex shrink-0 gap-2 border-b border-rule px-3 py-3" role="tablist" aria-label="How to choose">
          {tabBtn("recipe", "📖 From the book")}
          {tabBtn("type", "✏️ Something not in the book")}
        </div>
      )}
      {tab === "type" && mode === "request" ? (
        <form onSubmit={submitTyped} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          <div>
            <label htmlFor={typedId} className="label text-lg">What would you like?</label>
            <input id={typedId} className="field h-14 text-xl" maxLength={80} placeholder="e.g. Tacos! or Grandma's lasagna" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" enterKeyHint="done" />
          </div>
          {inBook.length > 0 && (
            <div className="rounded-xl bg-[#E3F2E7]/70 p-3">
              <p className="font-semibold">Is it one of these? They're in the book already:</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {inBook.map((r) => (
                  <button key={r.id} type="button" onClick={() => onRecipe(r)} className="tap min-h-12 rounded-3xl border-2 border-[#2F7D4F]/50 bg-white px-4 py-2 text-left text-lg leading-tight font-semibold hover:bg-[#D8F3DC]">{r.title}</button>
                ))}
              </div>
            </div>
          )}
          <div>
            <label htmlFor={noteId} className="label text-lg">A note (if you like)</label>
            <textarea id={noteId} rows={2} maxLength={200} className="field text-lg leading-snug" placeholder="e.g. the crunchy kind, like at Maya's house" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div>
            <p className="label text-lg">Which night?</p>
            <NightChips value={day} onChange={setDay} />
          </div>
          <button type="submit" className="btn-primary h-16 w-full text-xl" disabled={!typed.trim()}>🙋 Ask for it!</button>
        </form>
      ) : tab === "recipe" ? (
        <>
          <div className="shrink-0 px-4 pt-3">
            <label htmlFor={searchId} className="sr-only">Search recipes</label>
            <input id={searchId} type="search" className="field h-12 text-lg" placeholder="Search recipes or ingredients" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
            <WeeknightFilter value={weeknight} onChange={setWeeknight} scroll className="mt-2" />
            {busy && (
              <p className="mt-2 rounded-lg bg-[#D8F3DC] px-3 py-2 font-semibold text-[#1B4D2E]">
                ⚽ Busy night: {easyCount ? "⚡ Quick and 🍲 Slow cooker recipes first." : "no ⚡ Quick or 🍲 Slow cooker recipes match yet."}
              </p>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <AllergyGaps className="mb-3" />
            {error && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">Couldn't load the recipes: {error}</p>}
            {!recipes && !error && <p className="text-ink-soft" role="status">Loading…</p>}
            {recipes && shown.length === 0 && <p className="text-ink-soft">{q ? `No recipes match “${q}”.` : "No recipes match."}</p>}
            <ul className="space-y-2">
              {shown.map((r) => <PickRow key={r.id} recipe={r} action={mode === "plan" ? "Plan" : "Request"} onPick={() => onRecipe(r)} />)}
            </ul>
          </div>
        </>
      ) : (
        <form onSubmit={submitTyped} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <p className="text-ink-soft">Tap one, or type your own.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {TYPED.map((t) => (
              <button key={t} type="button" onClick={() => onText(t)} className="tap rounded-full border-2 border-rule bg-white/70 px-4 text-lg font-semibold hover:bg-paper-deep">
                {t}
              </button>
            ))}
          </div>
          <label htmlFor={typedId} className="label mt-6">Your own</label>
          <div className="flex gap-2">
            <input id={typedId} className="field h-12 text-lg" maxLength={80} placeholder="e.g. Grandma's for dinner" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            <button type="submit" className="btn-primary h-12 shrink-0 px-6 text-lg" disabled={!typed.trim()}>Plan</button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

/** One recipe in the picker, with a quick heads-up when someone won't like it. */
function PickRow({ recipe, action, onPick }: { recipe: PickRecipe; action: string; onPick: () => void }) {
  const verdicts = useVerdicts(recipe);
  const allergic = verdicts.filter((v) => v.hits.allergies.length).map((v) => v.member.display_name);
  const headsUp = verdicts.filter((v) => v.face === "headsUp" && !v.hits.allergies.length).map((v) => v.member.display_name);
  return (
    <li>
      <button type="button" onClick={onPick} className="tap flex w-full items-center gap-3 rounded-xl border border-rule bg-white/70 px-3 py-2 text-left hover:bg-paper-deep">
        <span aria-hidden className="size-3.5 shrink-0 rounded-full" style={{ background: recipe.chapters?.colour ?? "#ccc" }} />
        <span className="min-w-0 flex-1">
          <span className="block text-lg leading-tight font-semibold">
            {recipe.title}
            {recipe.variation_name && <span className="font-normal text-ink-soft"> ({recipe.variation_name})</span>}
          </span>
          <WeeknightBadges tags={recipe.weeknight_tags} size="sm" className="my-0.5" />
          <span className="block text-sm text-ink-soft">
            {[recipe.chapters?.name, recipe.servings ? `serves ${recipe.servings}` : null].filter(Boolean).join(" · ")}
            {allergic.length > 0 && <span className="font-semibold text-[#B42318]"> · ⚠ allergy: {allergic.join(", ")}</span>}
            {headsUp.length > 0 && <span className="text-[#9A3412]"> · 😬 {headsUp.join(", ")}</span>}
          </span>
        </span>
        <span className="shrink-0 rounded-lg bg-accent px-3 py-2 font-semibold text-paper">{action}</span>
      </button>
    </li>
  );
}
