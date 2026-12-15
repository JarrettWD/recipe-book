import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { supabase } from "../../lib/supabase";
import type { BookRecipe } from "../../lib/types";
import { Sheet } from "../plan/Sheet";
import { DancingMoose } from "../spin/Moose";
import { usePairings } from "./PairingsProvider";

/*
 * "Suggest sides": Moose (ask-moose, mode "sides") gives 3 sides that suit the dish and the family. Each ask
 * counts as one of the person's Moose questions; the answer is kept for this visit. A side that's in the book
 * can be linked; others can be looked for online ("Try something new") or added as a typed dish.
 */

type Side = { name: string; why: string; recipe_id: string | null };
const cache = new Map<string, Side[]>();

export function SidesSheet({ recipe, onClose }: { recipe: BookRecipe; onClose: () => void }) {
  const { recipes, pairingsOf, add } = usePairings();
  const navigate = useNavigate();
  const [sides, setSides] = useState<Side[] | null>(cache.get(recipe.id) ?? null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const linked = pairingsOf(recipe.id);

  async function ask() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const { data, error } = await supabase.functions.invoke<{ sides: Side[]; remaining: number }>("ask-moose", {
      body: { mode: "sides", recipeId: recipe.id, not: (sides ?? []).map((s) => s.name), tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
    });
    setBusy(false);
    if (!error && data) {
      cache.set(recipe.id, data.sides);
      setSides(data.sides);
      setRemaining(data.remaining);
      return;
    }
    let message = "Moose couldn't answer just now. Check the connection and try again.";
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
  // Opening it asks straight away (unless already asked during this visit).
  useEffect(() => {
    if (!cache.has(recipe.id)) void ask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(side: Side, to: { recipeId: string } | { label: string }) {
    setSaving(side.name);
    setError(await add(recipe.id, to, "suggested"));
    setSaving(null);
  }

  return (
    <Sheet heading={`Sides for ${recipe.title}`} onClose={onClose}>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {busy && (
          <div role="status" className="mb-4 flex items-center gap-3 rounded-2xl bg-[#F4E6CF] p-4">
            <DancingMoose mode="dance" className="size-16 shrink-0" />
            <p className="text-lg">Moose is thinking of sides… <span className="text-ink-soft">(10 to 20 seconds)</span></p>
          </div>
        )}
        {error && (
          <div role="alert" className="mb-4 rounded-xl bg-accent/10 p-3 text-accent">
            <p>{error}</p>
            {!sides && remaining !== 0 && !busy && <button type="button" className="btn-ghost mt-2 h-12" onClick={() => void ask()}>Try again</button>}
          </div>
        )}
        {sides && !busy && (
          <>
            <ol className="space-y-4">
              {sides.map((s) => {
                const ours = s.recipe_id ? recipes.find((r) => r.id === s.recipe_id) : undefined;
                const done = linked.some((p) => (ours ? p.recipe?.id === ours.id : p.title.toLowerCase() === s.name.toLowerCase()));
                return (
                  <li key={s.name} className="rounded-2xl border border-rule bg-white/70 p-4">
                    <h3 className="font-display text-2xl leading-tight font-semibold">{ours?.title ?? s.name}</h3>
                    {ours && <p className="mt-1 font-semibold text-[#2F7D4F]">📖 In our book</p>}
                    <p className="mt-1 text-lg leading-snug">{s.why}</p>
                    {done ? (
                      <p role="status" className="mt-3 flex min-h-14 items-center text-lg font-semibold text-[#2F7D4F]">✓ In “Goes well with”</p>
                    ) : ours ? (
                      <button type="button" className="btn-primary mt-3 h-14 w-full text-lg" disabled={!!saving} onClick={() => void save(s, { recipeId: ours.id })}>
                        {saving === s.name ? "Linking…" : "🔗 Link it"}
                      </button>
                    ) : (
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        <button type="button" className="btn-primary h-14 px-3 text-base" onClick={() => navigate(`/ideas?dish=${encodeURIComponent(s.name)}`)}>
                          🔎 Find a recipe online
                        </button>
                        <button type="button" className="btn-ghost h-14 px-3 text-base" disabled={!!saving} onClick={() => void save(s, { label: s.name })}>
                          {saving === s.name ? "Adding…" : "✏️ Add as a typed dish"}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className="btn-ghost h-12" disabled={remaining === 0} onClick={() => void ask()}>🔄 Three different ideas</button>
              {remaining != null && (
                <p className="text-sm text-ink-soft">
                  {remaining === 0 ? "That was your last Moose question for today." : `${remaining} Moose question${remaining === 1 ? "" : "s"} left today.`}
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
