import { useCallback, useState } from "react";
import { Link } from "react-router";
import { supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";
import { aNight, nightName } from "../globe/api";
import { planMeal, useLive, type Dish, type PlanRecipe } from "./api";
import { DayChooser, Sheet } from "./Sheet";
import { dayLabel, nightLabel, wantedNight } from "./week";
import { WishLinks } from "./WishList";

/*
 * Waiting requests, for Owner and Editors: who asked for what and when, with Plan it, No thanks and (for a typed
 * dish that isn't in the book) Find a recipe online and Import it. Used on This week and on the Requests page.
 * "Plan it" starts with the night they asked for, when they chose one that hasn't passed.
 */

/** A request: a recipe, a country night from Spin the globe (maybe with a dish they liked), or a typed dish. */
export type RequestRow = {
  id: string; recipe_id: string | null; country: string | null; dish: string | null; note: string | null;
  /** The night they'd like ("2026-12-26"); null for any night. Read it with wantedNight(): it may have passed. */
  wanted_day: string | null;
  requested_by: string; requester_name: string; created_at: string; recipes: PlanRecipe | null;
};
export const REQUEST_COLS = "id, recipe_id, country, dish, note, wanted_day, requested_by, requester_name, created_at, recipes(id, title, servings, ingredients, weeknight_tags, cook_min, total_min)";

/** Typed: a dish that isn't in the book. */
export const isTyped = (req: RequestRow) => !req.recipe_id && !req.country && !!req.dish;
/** What a request is for, in words. */
export const requestText = (req: RequestRow) =>
  isTyped(req) ? req.dish! : req.country ? `${aNight(req.country, true)}${req.dish ? ` (${req.dish})` : ""}` : (req.recipes?.title ?? "a recipe");
const shortName = (req: RequestRow) => (req.country ? nightName(req.country) : isTyped(req) ? req.dish! : (req.recipes?.title ?? "it"));

/** "today at 4:12 pm", "Mon, Dec 14 at 4:12 pm" */
function asked(iso: string): string {
  const d = new Date(iso);
  const day = d.toDateString() === new Date().toDateString() ? "today" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return `${day} at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/** The four buttons of a typed request: two rows of two on a phone, one row on a tablet */
const BIG = "min-w-[calc(50%-0.25rem)] flex-1 px-2 sm:min-w-0";

export function Requests({ me, days, page = false, say, onPlanned }: {
  me: Profile;
  /** The days "Plan it" offers */
  days: string[];
  /** On its own page: there's a message when nothing is waiting. (On This week, the card goes away.) */
  page?: boolean;
  say: (msg: string) => void;
  onPlanned?: () => void;
}) {
  const [requests, setRequests] = useState<RequestRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Being planned: `night` is the night they asked for, until another day is wanted */
  const [placing, setPlacing] = useState<{ req: RequestRow; days: string[]; plan: Record<string, { title: string }[]>; night: string | null } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("meal_requests").select(REQUEST_COLS).order("created_at");
    setError(error ? error.message : null);
    if (data) setRequests(data as unknown as RequestRow[]);
  }, []);
  useLive(["meal_requests"], "requests", load);

  async function drop(req: RequestRow) {
    const { error } = await supabase.from("meal_requests").delete().eq("id", req.id);
    if (error) return say(`Couldn't remove that request: ${error.message}`);
    if (isTyped(req)) say(`${req.dish} stays on the “Not in the book yet” list until you dismiss it there.`);
    await load();
  }
  async function choose(req: RequestRow) {
    const night = wantedNight(req.wanted_day);
    // The night they asked for may be outside the days shown here (another week).
    const offer = night && !days.includes(night) ? [...days, night].sort() : days;
    const { data, error } = await supabase.from("meal_plan").select("day, title").eq("slot", "dinner").in("day", offer).order("position");
    if (error) return say(`Couldn't look at the plan: ${error.message}`);
    const plan: Record<string, { title: string }[]> = {};
    for (const r of (data ?? []) as { day: string; title: string }[]) (plan[r.day] ??= []).push(r);
    setPlacing({ req, days: offer, plan, night });
  }
  async function place(req: RequestRow, day: string) {
    setPlacing(null);
    let dish: Dish;
    if (req.country) {
      const night = `🌍 ${nightName(req.country)}`;
      dish = req.recipes
        ? { recipe: { ...req.recipes, title: `${night}: ${req.recipes.title}` }, country: req.country }
        : { title: req.dish ? `${night}: ${req.dish}` : night, country: req.country };
    } else dish = isTyped(req) ? { title: req.dish! } : { recipe: req.recipes! };
    const res = await planMeal(me, day, dish);
    if (res.error) return say(`Couldn't plan that: ${res.error.message}`);
    await supabase.from("meal_requests").delete().eq("id", req.id);
    say(`${shortName(req)} is on ${dayLabel(day, "long")}.${req.requested_by === me.id ? "" : ` ${req.requester_name || "They"} will be pleased!`}`);
    onPlanned?.();
    await load();
  }

  if (error && !requests) return <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">Couldn't load the requests: {error}</p>;
  if (!requests) return page ? <p className="mt-6 text-center text-ink-soft" role="status">Loading…</p> : null;
  return (
    <>
      {requests.length > 0 ? (
        <section aria-label="Requests" className="mt-4 rounded-2xl border border-[#2F7D4F]/40 bg-[#E3F2E7]/60 p-3 sm:p-4">
          {!page && <h3 className="font-display text-xl font-semibold">Requests ({requests.length})</h3>}
          <ul className="divide-y divide-rule/70">
            {requests.map((req) => {
              const typed = isTyped(req);
              const night = wantedNight(req.wanted_day);
              return (
                <li key={req.id} className="flex flex-wrap items-center gap-2 py-3">
                  <div className={`w-full min-w-0 break-words ${typed ? "" : "sm:w-auto sm:flex-1"}`}>
                    <p className="text-lg leading-snug">
                      <span aria-hidden>🙋 </span>
                      <strong>{req.requester_name || "Someone"}</strong> asked for{" "}
                      {req.recipes && !req.country ? (
                        <Link to={`/book/${req.recipe_id}`} className="font-semibold text-accent underline underline-offset-2">{req.recipes.title}</Link>
                      ) : (
                        <strong>{requestText(req)}</strong>
                      )}
                      {night && <> for <strong className="whitespace-nowrap">{nightLabel(night)}</strong></>}
                      {typed && <span className="text-ink-soft"> (not in the book yet)</span>}
                    </p>
                    {req.note && <p>“{req.note}”</p>}
                    <p className="text-base text-ink-soft">{night ? "" : "Any night · "}{asked(req.created_at)}</p>
                  </div>
                  <button type="button" className={`btn-primary min-h-12 ${typed ? BIG : "max-sm:flex-1"}`} disabled={!req.recipes && !req.country && !typed} onClick={() => void choose(req)}>Plan it</button>
                  <button type="button" className={`btn-ghost min-h-12 ${typed ? BIG : "max-sm:flex-1"}`} onClick={() => void drop(req)}>No thanks</button>
                  {typed && <WishLinks dish={req.dish!} className={BIG} />}
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        page && <p className="mt-4 rounded-2xl border-2 border-dashed border-rule p-6 text-center text-lg text-ink-soft">No requests just now. All caught up!</p>
      )}
      {placing?.night && (
        <WantedNight req={placing.req} night={placing.night} planned={placing.plan[placing.night] ?? []}
          onPlan={() => void place(placing.req, placing.night!)} onOther={() => setPlacing({ ...placing, night: null })} onClose={() => setPlacing(null)} />
      )}
      {placing && !placing.night && (
        <DayChooser heading={`Which day for ${placing.req.country ? `the ${shortName(placing.req)}` : shortName(placing.req)}?`} days={placing.days} plan={placing.plan}
          wanted={wantedNight(placing.req.wanted_day)}
          onPick={(day) => void place(placing.req, day)} onClose={() => setPlacing(null)} />
      )}
    </>
  );
}

/** "Plan it" for a request with a night: that night, ready to go, or another day. */
function WantedNight({ req, night, planned, onPlan, onOther, onClose }: {
  req: RequestRow;
  night: string;
  planned: { title: string }[];
  onPlan: () => void;
  onOther: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet heading={`${shortName(req)} for ${nightLabel(night)}?`} onClose={onClose} fit>
      <div className="min-h-0 space-y-3 overflow-y-auto px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <p className="text-lg">
          {req.requester_name || "Someone"} asked for <strong>{shortName(req)}</strong> on <strong>{dayLabel(night, "long")}</strong>.{" "}
          {!planned.length && "Nothing is planned that night yet."}
        </p>
        {planned.length > 0 && (
          <p className="rounded-xl bg-[#FDF3DC] p-3 text-lg text-[#7A4E08]">That night already has <strong>{planned.map((d) => d.title).join(" + ")}</strong>.</p>
        )}
        <button type="button" onClick={onPlan} className="btn-primary min-h-16 w-full text-xl">
          {planned.length ? "Add as another dish" : `Plan it for ${nightLabel(night)}`}
        </button>
        <button type="button" onClick={onOther} className="btn-ghost min-h-16 w-full text-xl">Pick another day</button>
      </div>
    </Sheet>
  );
}
