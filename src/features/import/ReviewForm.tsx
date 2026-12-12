import { useRef, useState, type FormEvent } from "react";
import type { Chapter, Extraction, Ingredient, Step } from "../../lib/types";
import { ChapterPicker } from "../../components/ChapterPicker";

export interface Draft {
  title: string;
  servings: number | null;
  prep_min: number | null;
  cook_min: number | null;
  total_min: number | null;
  ingredients: Ingredient[];
  steps: Step[];
  tags: string[];
  notes: string;
  chapter_id: string;
}

interface Props {
  extraction: Extraction;
  sourceUrl: string;
  chapters: Chapter[];
  saving: boolean;
  onSave: (d: Draft) => void;
  onCancel: () => void;
}

const toNum = (v: string): number | null => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v))) || null);

export function ReviewForm({ extraction, sourceUrl, chapters, saving, onSave, onCancel }: Props) {
  const suggested = chapters.find((c) => c.name === extraction.suggested_chapter);
  const [d, setD] = useState<Draft>({
    title: extraction.title ?? "",
    servings: extraction.servings,
    prep_min: extraction.prep_min,
    cook_min: extraction.cook_min,
    total_min: extraction.total_min,
    ingredients: extraction.ingredients ?? [],
    steps: extraction.steps ?? [],
    tags: extraction.tags ?? [],
    notes: extraction.notes ?? "",
    // Left empty on purpose: choosing the chapter is a required step, even when one is suggested.
    chapter_id: "",
  });
  const [tagText, setTagText] = useState((extraction.tags ?? []).join(", "));
  const [triedSave, setTriedSave] = useState(false);
  const chapterRef = useRef<HTMLFieldSetElement>(null);
  const hasChapter = chapters.some((c) => c.id === d.chapter_id);
  const showChapterError = triedSave && !hasChapter;

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((prev) => ({ ...prev, [k]: v }));
  const setIng = (i: number, patch: Partial<Ingredient>) =>
    set("ingredients", d.ingredients.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setStep = (i: number, patch: Partial<Step>) =>
    set("steps", d.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!hasChapter) {
      setTriedSave(true);
      chapterRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      chapterRef.current?.focus({ preventScroll: true });
      return;
    }
    onSave({ ...d, tags: tagText.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean) });
  }

  let host = sourceUrl;
  try {
    host = new URL(sourceUrl).hostname.replace(/^www\./, "");
  } catch {
    /* keep raw */
  }

  return (
    <form onSubmit={submit} className="mt-8 grid gap-6 lg:grid-cols-[1fr_18rem]">
      {/* Original link: beside the form on wide screens, above it on phones */}
      <aside className="lg:order-2">
        <div className="rounded-xl border border-rule bg-paper-deep/60 p-4 lg:sticky lg:top-20">
          <p className="label">Original recipe</p>
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer"
            className="tap flex items-center break-all font-semibold text-accent underline underline-offset-4">
            {host} ↗
          </a>
          <p className="mt-2 text-sm text-ink-soft">
            Open it side by side and check the quantities. The method has been rewritten in our own words.
          </p>
          <p className="mt-2 text-sm text-ink-soft">
            Read from: {extraction.extraction_method === "json-ld" ? "the page's recipe data" : "the page text"}
          </p>
          {extraction.serving_suggestions?.length > 0 && (
            <div className="mt-4">
              <p className="label">Serve it with</p>
              <ul className="list-disc pl-5 text-sm">
                {extraction.serving_suggestions.map((s) => <li key={s}>{s}</li>)}
              </ul>
            </div>
          )}
        </div>
      </aside>

      <div className="min-w-0 space-y-6 lg:order-1">
        <section className="space-y-4">
          <div>
            <label className="label" htmlFor="title">Title</label>
            <input id="title" required className="field font-display text-xl" value={d.title}
              onChange={(e) => set("title", e.target.value)} />
          </div>
          <fieldset ref={chapterRef} tabIndex={-1} className="space-y-2 outline-none">
            <legend className="text-xl font-semibold">
              Chapter <span className="text-base font-normal text-[#B42318]">(required)</span>
            </legend>
            <p id="chapter-hint" className={`text-sm ${showChapterError ? "font-semibold text-[#B42318]" : "text-ink-soft"}`}>
              {showChapterError
                ? "Pick a chapter before saving."
                : suggested
                  ? `Tap the chapter this recipe belongs in. “${suggested.name}” is a suggestion.`
                  : "Tap the chapter this recipe belongs in."}{" "}
              Family Favourites fills itself from the family's ratings.
            </p>
            <ChapterPicker
              chapters={chapters}
              value={d.chapter_id}
              onChange={(id) => { set("chapter_id", id); setTriedSave(false); }}
              suggestedId={suggested?.id}
              invalid={showChapterError}
              describedBy="chapter-hint"
            />
          </fieldset>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {([["servings", "Serves"], ["prep_min", "Prep (min)"], ["cook_min", "Cook (min)"], ["total_min", "Total (min)"]] as const).map(
              ([k, label]) => (
                <div key={k}>
                  <label className="label" htmlFor={k}>{label}</label>
                  <input id={k} type="number" inputMode="numeric" min={0} className="field"
                    value={d[k] ?? ""} onChange={(e) => set(k, toNum(e.target.value))} />
                </div>
              ),
            )}
          </div>
          <div>
            <label className="label" htmlFor="tags">Tags (comma separated)</label>
            <input id="tags" className="field" value={tagText} onChange={(e) => setTagText(e.target.value)} />
          </div>
        </section>

        <section>
          <h3 className="text-2xl font-semibold">Ingredients</h3>
          <div className="mt-3 space-y-3">
            {d.ingredients.map((ing, i) => (
              <fieldset key={i} className="grid grid-cols-[5rem_5.5rem_1fr] gap-2 rounded-lg border border-rule p-2 sm:grid-cols-[5rem_6rem_1fr_1fr_auto]">
                <legend className="sr-only">Ingredient {i + 1}</legend>
                <input aria-label="Quantity" placeholder="Qty" className="field" value={ing.qty ?? ""}
                  onChange={(e) => setIng(i, { qty: e.target.value || null })} />
                <input aria-label="Unit" placeholder="Unit" className="field" value={ing.unit ?? ""}
                  onChange={(e) => setIng(i, { unit: e.target.value || null })} />
                <input aria-label="Ingredient" placeholder="Ingredient" className="field" value={ing.item}
                  onChange={(e) => setIng(i, { item: e.target.value })} />
                <input aria-label="Preparation" placeholder="Prep, e.g. diced" className="field col-span-2 sm:col-span-1"
                  value={ing.prep ?? ""} onChange={(e) => setIng(i, { prep: e.target.value || null })} />
                <button type="button" className="btn-ghost px-3" aria-label={`Remove ${ing.item || "ingredient"}`}
                  onClick={() => set("ingredients", d.ingredients.filter((_, j) => j !== i))}>✕</button>
              </fieldset>
            ))}
          </div>
          <button type="button" className="btn-ghost mt-3"
            onClick={() => set("ingredients", [...d.ingredients, { qty: null, unit: null, item: "", prep: null }])}>
            + Add ingredient
          </button>
        </section>

        <section>
          <label htmlFor="notes" className="text-2xl font-semibold font-display">Notes</label>
          <p className="text-sm text-ink-soft">Tips, substitutions and serving ideas. One per line — they show in the Family notes box.</p>
          <textarea id="notes" rows={4} className="field mt-2 min-h-28 leading-relaxed" value={d.notes}
            onChange={(e) => set("notes", e.target.value)} />
        </section>

        <section>
          <h3 className="text-2xl font-semibold">Method</h3>
          <ol className="mt-3 space-y-3">
            {d.steps.map((s, i) => (
              <li key={i} className="rounded-lg border border-rule p-3">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent font-display font-semibold text-paper">
                    {i + 1}
                  </span>
                  <label className="ml-auto flex items-center gap-2 text-sm text-ink-soft">
                    Timer (min)
                    <input type="number" inputMode="numeric" min={0} className="field w-24"
                      value={s.timer_sec != null ? Math.round(s.timer_sec / 60) : ""}
                      onChange={(e) => { const m = toNum(e.target.value); setStep(i, { timer_sec: m == null ? null : m * 60 }); }} />
                  </label>
                  <button type="button" className="btn-ghost px-3" aria-label={`Remove step ${i + 1}`}
                    onClick={() => set("steps", d.steps.filter((_, j) => j !== i))}>✕</button>
                </div>
                <label className="sr-only" htmlFor={`step-${i}`}>Step {i + 1}</label>
                <textarea id={`step-${i}`} rows={3} className="field mt-2 min-h-24 leading-relaxed"
                  value={s.text} onChange={(e) => setStep(i, { text: e.target.value })} />
              </li>
            ))}
          </ol>
          <button type="button" className="btn-ghost mt-3"
            onClick={() => set("steps", [...d.steps, { n: d.steps.length + 1, text: "", timer_sec: null }])}>
            + Add step
          </button>
        </section>

        <div className="sticky bottom-0 -mx-4 flex gap-3 border-t border-rule bg-paper/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0">
          <button type="submit" aria-describedby={hasChapter ? undefined : "save-needs-chapter"}
            className={`btn-primary flex-1 text-lg sm:flex-none ${hasChapter ? "" : "opacity-60"}`} disabled={saving}>
            {saving ? "Saving…" : "Save to book"}
          </button>
          {!hasChapter && (
            <span id="save-needs-chapter" className="hidden self-center text-sm text-ink-soft sm:inline">Pick a chapter first</span>
          )}
          <button type="button" className="btn-ghost" onClick={onCancel} disabled={saving}>Discard</button>
        </div>
      </div>
    </form>
  );
}
