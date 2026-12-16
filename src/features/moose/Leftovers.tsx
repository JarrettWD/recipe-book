import { useEffect, useId, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { FamilyNote } from "../../lib/types";
import { planMeal } from "../plan/api";
import { PageSheet } from "../../components/PageSheet";
import { DayChooser } from "../plan/Sheet";
import { addDays, dayLabel, weekDays, weekFrom } from "../plan/week";
import { DancingMoose } from "../spin/Moose";

/*
 * Leftover ideas: Moose (ask-moose, mode "leftovers") gives 3 ways to turn a dish's leftovers into a
 * different meal, with how long they keep. Each ask counts as one of the person's Moose questions; the
 * answer is kept for this visit, so opening it again for the same dish doesn't ask again.
 * Owner/Editor: "Add to this week" (a typed dish "Leftovers: …") and "Save as family note" on the recipe.
 */

export type LeftoverIdea = { name: string; why: string; need: string[]; steps: string[] };
type Answer = { fridge: string; freezer: string; tip: string; ideas: LeftoverIdea[] };

/** What the leftovers are: a recipe from the book, or typed in ("half a roast chicken and rice"). */
export type LeftoverOf = { recipe: { id: string; title: string } } | { text: string } | null;

const cache = new Map<string, Answer>();
const keyOf = (of: LeftoverOf) => (!of ? "" : "recipe" in of ? `r:${of.recipe.id}` : `t:${of.text.trim().toLowerCase()}`);
const labelOf = (of: LeftoverOf) => (!of ? "" : "recipe" in of ? of.recipe.title : of.text.trim());

export function LeftoversSheet({ of: start, week, onClose, onNoteSaved, onPlanned }: {
  /** null: ask what's left over first */
  of: LeftoverOf;
  /** Which week "Add to this week" offers (Monday); this week by default */
  week?: string;
  onClose: () => void;
  onNoteSaved?: (recipeId: string, note: FamilyNote) => void;
  /** After "Add to this week", e.g. so the planner shows it */
  onPlanned?: () => void;
}) {
  const { profile } = useAuth();
  const editor = canEdit(profile);
  const [of, setOf] = useState<LeftoverOf>(start);
  const [answer, setAnswer] = useState<Answer | null>(start ? cache.get(keyOf(start)) ?? null : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [placing, setPlacing] = useState<LeftoverIdea | null>(null);
  const [weekPlan, setWeekPlan] = useState<Record<string, { title: string }[]>>({});
  const [done, setDone] = useState<Record<string, string>>({}); // idea name -> "Planned for Tue" / "Saved"
  const inputId = useId();
  const monday = week ?? weekFrom(null);

  async function ask(what: LeftoverOf) {
    if (!what || busy) return;
    setOf(what);
    setError(null);
    setAnswer(null);
    setDone({});
    setBusy(true);
    const { data, error } = await supabase.functions.invoke<{ leftovers: Answer; remaining: number }>("ask-moose", {
      body: {
        mode: "leftovers",
        ...("recipe" in what ? { recipeId: what.recipe.id } : { leftover: what.text.trim() }),
      },
    });
    setBusy(false);
    if (!error && data) {
      cache.set(keyOf(what), data.leftovers);
      setAnswer(data.leftovers);
      setRemaining(data.remaining);
      return;
    }
    let message = "Chef Moose couldn't answer just now. Check the connection and try again.";
    const ctx = (error as { context?: Response } | null)?.context;
    if (ctx && typeof ctx.json === "function") {
      try {
        const body = await ctx.json();
        message = body.error ?? message;
        if (body.limitReached) setRemaining(0);
      } catch {
        /* not JSON */
      }
    }
    setError(message);
  }

  // Opened for a dish: ask straight away (unless already asked during this visit).
  useEffect(() => {
    if (start && !cache.has(keyOf(start))) void ask(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (text.trim()) void ask({ text: text.trim() });
  }

  async function chooseDay(idea: LeftoverIdea) {
    const { data } = await supabase.from("meal_plan").select("day, title").eq("slot", "dinner").gte("day", monday).lte("day", addDays(monday, 6)).order("position");
    const byDay: Record<string, { title: string }[]> = {};
    for (const r of (data ?? []) as { day: string; title: string }[]) (byDay[r.day] ??= []).push(r);
    setWeekPlan(byDay);
    setPlacing(idea);
  }
  async function addToDay(idea: LeftoverIdea, day: string) {
    setPlacing(null);
    if (!profile) return;
    const res = await planMeal(profile, day, { title: `Leftovers: ${idea.name}`.slice(0, 80) });
    if (res.error) return setError(`Couldn't add it: ${res.error.message}`);
    setDone((d) => ({ ...d, [`plan:${idea.name}`]: `✓ On ${dayLabel(day)}` }));
    onPlanned?.();
  }
  async function saveNote(idea: LeftoverIdea) {
    if (!profile || !of || !("recipe" in of)) return;
    const body = [
      `Leftover idea: ${idea.name}. ${idea.why}`,
      idea.need.length ? `You'll also need: ${idea.need.join("; ")}.` : "",
      idea.steps.map((s, i) => `${i + 1}. ${s}`).join("\n"),
    ].filter(Boolean).join("\n");
    const { data, error } = await supabase.from("family_notes").insert({ recipe_id: of.recipe.id, author_id: profile.id, body }).select("id, body, created_at").single();
    if (error) return setError(`Couldn't save the note: ${error.message}`);
    setDone((d) => ({ ...d, [`note:${idea.name}`]: "✓ Saved to Family notes" }));
    onNoteSaved?.(of.recipe.id, data as FamilyNote);
  }

  const forRecipe = !!of && "recipe" in of;

  return (
    <PageSheet
      heading="Leftover ideas"
      sub={of ? `For leftover ${labelOf(of)}` : undefined}
      icon={<span aria-hidden className="text-3xl">💡</span>}
      headerClass="bg-[#FFF3C4]"
      onClose={onClose}
      // Typed leftovers (also "something else" after an answer)
      footer={(!start || "text" in start) && (
        <form onSubmit={submit}>
          <label htmlFor={inputId} className="label">What can I make with leftover…</label>
          <div className="flex gap-2">
            <input id={inputId} className="field h-14 min-w-0 flex-1 text-lg" maxLength={200} value={text} onChange={(e) => setText(e.target.value)}
              placeholder="e.g. half a roast chicken and rice" autoComplete="off" enterKeyHint="go" />
            <button type="submit" className="btn-primary h-14 shrink-0 px-5 text-lg" disabled={busy || !text.trim()}>Ask</button>
          </div>
        </form>
      )}
    >
      <div className="wrap-anywhere">
        {!of && !busy && <p className="text-lg text-ink-soft">Tell Chef Moose what's left over to get three new meal ideas.</p>}
        {busy && (
          <div role="status" className="flex items-center gap-3 rounded-2xl bg-[#F4E6CF] p-4">
            <DancingMoose mode="dance" className="size-16 shrink-0" />
            <p className="text-lg">Chef Moose is thinking up leftover ideas… <span className="text-ink-soft">(about 10 seconds)</span></p>
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-xl bg-accent/10 p-3 text-accent">
            <p>{error}</p>
            {of && remaining !== 0 && !busy && (
              <button type="button" className="btn-ghost mt-2 h-12" onClick={() => void ask(of)}>Try again</button>
            )}
          </div>
        )}

        {answer && (
          <>
            {/* Food safety first */}
            <section aria-label="Keeping leftovers safe" className="rounded-2xl border-2 border-[#2F7D4F]/40 bg-[#E3F2E7]/70 p-3">
              <h3 className="font-display text-lg font-semibold">🧊 Keeping them safe</h3>
              <ul className="mt-1 space-y-1 text-base leading-snug">
                {answer.fridge && <li><strong>Fridge:</strong> {answer.fridge}</li>}
                {answer.freezer && <li><strong>Freezer:</strong> {answer.freezer}</li>}
                <li><strong>Reheat</strong> until steaming hot all the way through, to <strong>74 °C (165 °F)</strong>. Only reheat once.</li>
                {answer.tip && <li>{answer.tip}</li>}
              </ul>
            </section>

            <ol className="mt-4 space-y-4">
              {answer.ideas.map((idea, n) => (
                <li key={idea.name} className="rounded-2xl border border-rule bg-white/70 p-4">
                  <h3 className="font-display text-2xl leading-tight font-semibold">
                    <span className="text-ink-soft">{n + 1}. </span>{idea.name}
                  </h3>
                  <p className="mt-1 text-lg leading-snug">{idea.why}</p>
                  {idea.need.length > 0 && (
                    <>
                      <h4 className="mt-3 font-semibold">You'll also need</h4>
                      <ul className="mt-1 list-disc space-y-0.5 pl-6">
                        {idea.need.map((x) => <li key={x}>{x}</li>)}
                      </ul>
                    </>
                  )}
                  <h4 className="mt-3 font-semibold">Quick steps</h4>
                  <ol className="mt-1 list-decimal space-y-1 pl-6">
                    {idea.steps.map((s) => <li key={s}>{s}</li>)}
                  </ol>
                  {editor && (
                    <div className={`mt-3 grid gap-2 ${forRecipe ? "sm:grid-cols-2" : ""}`}>
                      <button type="button" className="btn-primary h-14 text-base" disabled={!!done[`plan:${idea.name}`]} onClick={() => void chooseDay(idea)}>
                        {done[`plan:${idea.name}`] ?? "📅 Add to this week"}
                      </button>
                      {forRecipe && (
                        <button type="button" className="btn-ghost h-14 text-base" disabled={!!done[`note:${idea.name}`]} onClick={() => void saveNote(idea)}>
                          {done[`note:${idea.name}`] ?? "📝 Save as family note"}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className="btn-ghost h-12" disabled={busy || remaining === 0} onClick={() => void ask(of)}>🔄 Three different ideas</button>
              {remaining != null && <p className="text-sm text-ink-soft">{remaining === 0 ? "That was your last Chef Moose question for today." : `${remaining} Chef Moose question${remaining === 1 ? "" : "s"} left today.`}</p>}
            </div>
          </>
        )}
      </div>
      {placing && (
        <DayChooser inPage heading={`Which day for ${placing.name}?`} days={weekDays(monday)} plan={weekPlan}
          onPick={(day) => void addToDay(placing, day)} onClose={() => setPlacing(null)} />
      )}
    </PageSheet>
  );
}

type Variant = "bar" | "fab" | "float";
const BUTTON: Record<Variant, string> = {
  // Phone: beside Ask Moose in the bottom bar
  bar: "tap flex size-14 shrink-0 flex-col items-center justify-center rounded-xl border-2 border-[#7A5A3A]/40 bg-[#FFF3C4] text-[11px] leading-none font-semibold hover:bg-[#FFE89A]",
  // Short phone: round floating button
  fab: "grid size-14 place-items-center rounded-full border-2 border-[#7A5A3A]/40 bg-[#FFF3C4] text-2xl shadow-lg hover:bg-[#FFE89A]",
  // Tablet / laptop: a pill above Ask Moose
  float:
    "fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(max(1rem,env(safe-area-inset-bottom))+4.75rem)] z-30 flex h-14 items-center gap-2 rounded-full border-2 border-[#7A5A3A]/40 bg-[#FFF3C4] pr-5 pl-4 text-lg font-semibold text-ink shadow-lg hover:bg-[#FFE89A]",
};

/** "Leftover ideas" on a recipe page. */
export function LeftoversButton({ recipeId, recipeTitle, variant, onNoteSaved }: {
  recipeId: string;
  recipeTitle: string;
  variant: Variant;
  onNoteSaved?: (recipeId: string, note: FamilyNote) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={BUTTON[variant]} onClick={() => setOpen(true)} aria-label={`Leftover ideas for ${recipeTitle}`} title="Leftover ideas">
        <span aria-hidden className={variant === "bar" ? "text-2xl" : ""}>💡</span>
        {variant === "bar" && <span>Leftovers</span>}
        {variant === "float" && <span>Leftover ideas</span>}
      </button>
      {open && <LeftoversSheet of={{ recipe: { id: recipeId, title: recipeTitle } }} onClose={() => setOpen(false)} onNoteSaved={onNoteSaved} />}
    </>
  );
}
