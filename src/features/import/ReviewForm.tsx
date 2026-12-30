import { useRef, useState, type FormEvent } from "react";
import type { Chapter, Extraction, Ingredient, Step } from "../../lib/types";
import { ChapterPicker } from "../../components/ChapterPicker";
import { PhotoViewer } from "../../components/PhotoViewer";
import { OriginFields } from "../passport/OriginFields";
import { WeeknightPicker } from "../../components/Weeknight";
import { cleanWeeknightTags } from "../../lib/weeknight";
import { SourceFields } from "../../components/SourceFields";
import type { SourceDraft } from "../../lib/recipeSource";
import { linkProblem } from "../../lib/sourceSite";

/** Notes on fields Claude wasn't sure about, by field name ("title", "qty", "text" …). */
type Flags = Record<string, string>;
/** Yellow for "check this against the photo". */
const UNSURE = "border-[#C99A00]! bg-[#FFF4B8]!";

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
  /** Where the dish is from (cooking passport) */
  origin_country: string | null;
  origin_label: string;
  /** ⚡ Quick, 🍲 Slow cooker, ❄️ Make-ahead */
  weeknight_tags: string[];
  /** Pasted text and photos: where it's from; null for the family's own recipe */
  source: SourceDraft | null;
}

interface Props {
  extraction: Extraction;
  /** From a link: the page it came from */
  sourceUrl?: string;
  /** From pasted text: what was pasted, and whether the method was kept as written */
  pasted?: { text: string; family: boolean };
  /** From photos: links to the (shrunk) photos, in order */
  photos?: string[];
  /** Pasted text and photos: ask "Where's it from?", starting with this link (from a failed link import) */
  credit?: { link: string; family: boolean };
  /** From a PDF: a local link to it, the pages the recipe is on, and whether the method was kept as written */
  pdf?: { url: string; name: string; first_page: number; pages: string; family: boolean; dishPhoto?: string };
  /** e.g. "Recipe 2 of 3 to check" above the form */
  heading?: string;
  saveLabel?: string;
  cancelLabel?: string;
  chapters: Chapter[];
  saving: boolean;
  onSave: (d: Draft) => void;
  onCancel: () => void;
}

const toNum = (v: string): number | null => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v))) || null);

export function ReviewForm({ extraction, sourceUrl, pasted, photos, credit, pdf, heading, saveLabel = "Save to book", cancelLabel = "Discard", chapters, saving, onSave, onCancel }: Props) {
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
    origin_country: extraction.origin_country ?? null,
    origin_label: extraction.origin_label ?? "",
    weeknight_tags: cleanWeeknightTags(extraction.weeknight_tags),
    source: null,
  });
  const [source, setSource] = useState<SourceDraft>({ name: extraction.source_name ?? "", link: credit?.link || (extraction.source_url ?? "") });
  const [ownRecipe, setOwnRecipe] = useState(!!credit?.family);
  const sourceRef = useRef<HTMLElement>(null);
  const [tagText, setTagText] = useState((extraction.tags ?? []).join(", "));

  // Fields Claude wasn't sure about (photos only). They stay yellow until edited; ingredient and step
  // flags travel with their row when rows are removed or added.
  const [flags, setFlags] = useState(() => {
    const top: Flags = {};
    const ing: Flags[] = (extraction.ingredients ?? []).map(() => ({}));
    const step: Flags[] = (extraction.steps ?? []).map(() => ({}));
    for (const u of extraction.uncertain ?? []) {
      const [list, i, part] = u.field.split(".");
      const note = u.note || "Check this against the original.";
      if (!i) top[list] = note;
      else if (list === "ingredients" && ing[+i]) ing[+i][part] = note;
      else if (list === "steps" && step[+i]) step[+i][part] = note;
    }
    return { top, ing, step };
  });
  const [viewing, setViewing] = useState<number | null>(null);
  const unsureCount =
    Object.keys(flags.top).length +
    flags.ing.reduce((n, f) => n + Object.keys(f).length, 0) +
    flags.step.reduce((n, f) => n + Object.keys(f).length, 0);
  const clearTop = (k: string) => flags.top[k] && setFlags((f) => ({ ...f, top: omit(f.top, [k]) }));
  const [triedSave, setTriedSave] = useState(false);
  const chapterRef = useRef<HTMLFieldSetElement>(null);
  const hasChapter = chapters.some((c) => c.id === d.chapter_id);
  const showChapterError = triedSave && !hasChapter;

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setD((prev) => ({ ...prev, [k]: v }));
    clearTop(k);
  };
  const setIng = (i: number, patch: Partial<Ingredient>) => {
    set("ingredients", d.ingredients.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    setFlags((f) => ({ ...f, ing: f.ing.map((x, j) => (j === i ? omit(x, Object.keys(patch)) : x)) }));
  };
  const setStep = (i: number, patch: Partial<Step>) => {
    set("steps", d.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    if ("text" in patch) setFlags((f) => ({ ...f, step: f.step.map((x, j) => (j === i ? omit(x, ["text"]) : x)) }));
  };
  const removeIng = (i: number) => {
    set("ingredients", d.ingredients.filter((_, j) => j !== i));
    setFlags((f) => ({ ...f, ing: f.ing.filter((_, j) => j !== i) }));
  };
  const removeStep = (i: number) => {
    set("steps", d.steps.filter((_, j) => j !== i));
    setFlags((f) => ({ ...f, step: f.step.filter((_, j) => j !== i) }));
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!hasChapter) {
      setTriedSave(true);
      chapterRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      chapterRef.current?.focus({ preventScroll: true });
      return;
    }
    if (credit && !ownRecipe && linkProblem(source.link)) {
      sourceRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      sourceRef.current?.querySelector<HTMLInputElement>("#source-link")?.focus({ preventScroll: true });
      return;
    }
    onSave({ ...d, source: credit && !ownRecipe ? source : null, tags: tagText.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean) });
  }

  let host = sourceUrl ?? "";
  try {
    host = new URL(host).hostname.replace(/^www\./, "");
  } catch {
    /* keep raw */
  }
  const fromPhotos = !!photos?.length;
  /** Photos and PDFs can have things Claude wasn't sure it read right */
  const checkable = fromPhotos || !!pdf;
  const original = pdf ? "the PDF" : "the photo";
  /** Links a yellow field to its "check" note, for screen readers. */
  const unsure = (note: string | undefined, id: string) => (note ? { "aria-describedby": id } : {});

  return (
    <form onSubmit={submit} className={`mt-8 grid gap-6 ${checkable ? "lg:grid-cols-[1fr_26rem]" : "lg:grid-cols-[1fr_18rem]"}`}>
      {/* The original: beside the form on wide screens, above it on phones */}
      <aside className="lg:order-2">
        <div className="rounded-xl border border-rule bg-paper-deep/60 p-4 lg:sticky lg:top-20 lg:max-h-[calc(100svh-6rem)] lg:overflow-y-auto">
          <p className="label">Original recipe</p>
          {fromPhotos ? (
            <>
              <ul className="grid grid-cols-3 gap-2 lg:grid-cols-1">
                {photos!.map((src, i) => (
                  <li key={src}>
                    <button type="button" onClick={() => setViewing(i)} aria-label={`Zoom photo ${i + 1} of the original`}
                      className="block w-full overflow-hidden rounded-lg border border-rule bg-paper hover:opacity-90">
                      <img src={src} alt="" className="h-32 w-full object-cover lg:h-auto lg:object-contain" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm text-ink-soft">
                Tap a photo to zoom. The method keeps the original's own words, just tidied into steps.
              </p>
            </>
          ) : pdf ? (
            <>
              <a href={`${pdf.url}#page=${pdf.first_page}`} target="_blank" rel="noopener noreferrer"
                className="tap flex items-center break-all font-semibold text-accent underline underline-offset-4">
                Open the PDF at {pdf.pages} ↗
              </a>
              <p className="mt-1 text-sm break-all text-ink-soft">{pdf.name}</p>
              <p className="mt-2 text-sm text-ink-soft">
                {pdf.family
                  ? "Your family's own recipe: the method keeps the original's words, just tidied into steps."
                  : "The method has been rewritten in our own words. Check the quantities against the PDF."}
              </p>
              {pdf.dishPhoto && (
                <div className="mt-3">
                  <p className="label">“Our result” photo</p>
                  <img src={pdf.dishPhoto} alt="The dish, from the PDF" className="w-full rounded-lg border border-rule object-cover" />
                </div>
              )}
            </>
          ) : pasted ? (
            <>
              <p className="max-h-48 overflow-y-auto rounded-lg border border-rule bg-paper p-3 text-sm break-words whitespace-pre-wrap lg:max-h-96">{pasted.text}</p>
              <p className="mt-2 text-sm text-ink-soft">
                {pasted.family
                  ? "Your family's own recipe: the method keeps the original's words, just tidied into steps."
                  : "The method has been rewritten in our own words. Check the quantities against what you pasted."}
              </p>
            </>
          ) : (
            <>
              {extraction.video && extraction.video.url !== sourceUrl && (
                <a href={extraction.video.url} target="_blank" rel="noopener noreferrer"
                  className="tap flex items-center font-semibold text-accent underline underline-offset-4">
                  ▶ Video by {extraction.video.creator || "YouTube"} ↗
                </a>
              )}
              <a href={sourceUrl} target="_blank" rel="noopener noreferrer"
                className="tap flex items-center break-all font-semibold text-accent underline underline-offset-4">
                {host} ↗
              </a>
              <p className="mt-2 text-sm text-ink-soft">
                Open it side by side and check the quantities. The method has been rewritten in our own words.
              </p>
              <p className="mt-2 text-sm text-ink-soft">
                Read from: {extraction.extraction_method === "json-ld" ? "the page's recipe data" : extraction.video ? "the YouTube video's description" : "the page text"}
              </p>
            </>
          )}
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
        {heading && <h3 className="text-2xl font-semibold">{heading}</h3>}
        {checkable && (
          <p role="status" className={`rounded-lg p-3 ${unsureCount ? "border border-[#C99A00] bg-[#FFF4B8]" : "bg-paper-deep/60"}`}>
            {unsureCount
              ? <><strong>{unsureCount} {unsureCount === 1 ? "thing" : "things"} to check:</strong> Claude wasn't sure it read {unsureCount === 1 ? "it" : "them"} right, so {unsureCount === 1 ? "it's" : "they're"} in yellow. Compare with {original} and fix if needed — the yellow goes once you edit a field or tap “Looks right”.</>
              : `Claude read everything clearly. Still give it a quick check against ${original}.`}
          </p>
        )}
        <section className="space-y-4">
          <div>
            <label className="label" htmlFor="title">Title</label>
            <input id="title" required {...unsure(flags.top.title, "unsure-title")}
              className={`field font-display text-xl ${flags.top.title ? UNSURE : ""}`} value={d.title}
              onChange={(e) => set("title", e.target.value)} />
            <UnsureNote id="unsure-title" note={flags.top.title} onOk={() => clearTop("title")} />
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
                  <input id={k} type="number" inputMode="numeric" min={0} {...unsure(flags.top[k], `unsure-${k}`)}
                    className={`field ${flags.top[k] ? UNSURE : ""}`}
                    value={d[k] ?? ""} onChange={(e) => set(k, toNum(e.target.value))} />
                  <UnsureNote id={`unsure-${k}`} note={flags.top[k]} onOk={() => clearTop(k)} />
                </div>
              ),
            )}
          </div>
          <div>
            <label className="label" htmlFor="tags">Tags (comma separated)</label>
            <input id="tags" className="field" value={tagText} onChange={(e) => setTagText(e.target.value)} />
          <div className="mt-5">
            <WeeknightPicker value={d.weeknight_tags} onChange={(v) => set("weeknight_tags", v)} times={d} />
          </div>
          <div className="mt-5">
            <OriginFields country={d.origin_country} label={d.origin_label}
              onChange={(country, label) => setD((prev) => ({ ...prev, origin_country: country, origin_label: label }))} />
          </div>
          </div>
        </section>

        {credit && (
          <section ref={sourceRef} aria-labelledby="source-heading">
            <h3 id="source-heading" className="text-2xl font-semibold">Where's it from?</h3>
            <label className="tap flex cursor-pointer items-center gap-3">
              <input type="checkbox" className="size-6 shrink-0 accent-accent" checked={ownRecipe} onChange={(e) => setOwnRecipe(e.target.checked)} />
              Our family's own recipe (no credit line)
            </label>
            {!ownRecipe && <div className="mt-2"><SourceFields value={source} onChange={setSource} /></div>}
          </section>
        )}

        <section>
          <h3 className="text-2xl font-semibold">Ingredients</h3>
          <div className="mt-3 space-y-3">
            {d.ingredients.map((ing, i) => {
              const f = flags.ing[i] ?? {};
              const noteId = `unsure-ing-${i}`;
              const cls = (part: string) => `field ${f[part] ? UNSURE : ""}`;
              const desc = (part: string) => (f[part] ? { "aria-describedby": noteId } : {});
              const notes = (["qty", "unit", "item", "prep"] as const).filter((k) => f[k]).map((k) => f[k]);
              return (
                <fieldset key={i} className={`grid grid-cols-[5rem_5.5rem_1fr] gap-2 rounded-lg border p-2 sm:grid-cols-[5rem_6rem_1fr_1fr_auto] ${notes.length ? "border-[#C99A00]" : "border-rule"}`}>
                  <legend className="sr-only">Ingredient {i + 1}</legend>
                  <input aria-label="Quantity" placeholder="Qty" className={cls("qty")} {...desc("qty")} value={ing.qty ?? ""}
                    onChange={(e) => setIng(i, { qty: e.target.value || null })} />
                  <input aria-label="Unit" placeholder="Unit" className={cls("unit")} {...desc("unit")} value={ing.unit ?? ""}
                    onChange={(e) => setIng(i, { unit: e.target.value || null })} />
                  <input aria-label="Ingredient" placeholder="Ingredient" className={cls("item")} {...desc("item")} value={ing.item}
                    onChange={(e) => setIng(i, { item: e.target.value })} />
                  <input aria-label="Preparation" placeholder="Prep, e.g. diced" className={`${cls("prep")} col-span-2 sm:col-span-1`} {...desc("prep")}
                    value={ing.prep ?? ""} onChange={(e) => setIng(i, { prep: e.target.value || null })} />
                  <button type="button" className="btn-ghost px-3" aria-label={`Remove ${ing.item || "ingredient"}`}
                    onClick={() => removeIng(i)}>✕</button>
                  {notes.length > 0 && (
                    <UnsureNote id={noteId} note={[...new Set(notes)].join(" · ")} className="col-span-full"
                      onOk={() => setFlags((fl) => ({ ...fl, ing: fl.ing.map((x, j) => (j === i ? {} : x)) }))} />
                  )}
                </fieldset>
              );
            })}
          </div>
          <button type="button" className="btn-ghost mt-3"
            onClick={() => {
              set("ingredients", [...d.ingredients, { qty: null, unit: null, item: "", prep: null }]);
              setFlags((f) => ({ ...f, ing: [...f.ing, {}] }));
            }}>
            + Add ingredient
          </button>
        </section>

        <section>
          <label htmlFor="notes" className="text-2xl font-semibold font-display">Notes</label>
          <p className="text-sm text-ink-soft">Tips, substitutions and serving ideas. One per line — they show in the Family notes box.</p>
          <textarea id="notes" rows={4} {...unsure(flags.top.notes, "unsure-notes")}
            className={`field mt-2 min-h-28 leading-relaxed ${flags.top.notes ? UNSURE : ""}`} value={d.notes}
            onChange={(e) => set("notes", e.target.value)} />
          <UnsureNote id="unsure-notes" note={flags.top.notes} onOk={() => clearTop("notes")} />
        </section>

        <section>
          <h3 className="text-2xl font-semibold">Method</h3>
          {!extraction.steps?.length && (
            <p className="mt-2 rounded-lg border border-[#C99A00] bg-[#FFF4B8] p-3">
              No method was written down, only the ingredients. Add the steps here if you know them.
            </p>
          )}
          <ol className="mt-3 space-y-3">
            {d.steps.map((s, i) => (
              <li key={i} className={`rounded-lg border p-3 ${flags.step[i]?.text ? "border-[#C99A00]" : "border-rule"}`}>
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
                    onClick={() => removeStep(i)}>✕</button>
                </div>
                <label className="sr-only" htmlFor={`step-${i}`}>Step {i + 1}</label>
                <textarea id={`step-${i}`} rows={3} {...unsure(flags.step[i]?.text, `unsure-step-${i}`)}
                  className={`field mt-2 min-h-24 leading-relaxed ${flags.step[i]?.text ? UNSURE : ""}`}
                  value={s.text} onChange={(e) => setStep(i, { text: e.target.value })} />
                <UnsureNote id={`unsure-step-${i}`} note={flags.step[i]?.text}
                  onOk={() => setFlags((fl) => ({ ...fl, step: fl.step.map((x, j) => (j === i ? omit(x, ["text"]) : x)) }))} />
              </li>
            ))}
          </ol>
          <button type="button" className="btn-ghost mt-3"
            onClick={() => {
              set("steps", [...d.steps, { n: d.steps.length + 1, text: "", timer_sec: null }]);
              setFlags((f) => ({ ...f, step: [...f.step, {}] }));
            }}>
            + Add step
          </button>
        </section>

        <div className="sticky bottom-0 -mx-4 flex gap-3 border-t border-rule bg-paper/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0">
          <button type="submit" aria-describedby={hasChapter ? undefined : "save-needs-chapter"}
            className={`btn-primary flex-1 text-lg sm:flex-none ${hasChapter ? "" : "opacity-60"}`} disabled={saving}>
            {saving ? "Saving…" : saveLabel}
          </button>
          {!hasChapter ? (
            <span id="save-needs-chapter" className="hidden self-center text-sm text-ink-soft sm:inline">Pick a chapter first</span>
          ) : unsureCount > 0 && (
            <span className="hidden self-center rounded-md bg-[#FFF4B8] px-2 py-1 text-sm sm:inline">{unsureCount} yellow to check</span>
          )}
          <button type="button" className="btn-ghost" onClick={onCancel} disabled={saving}>{cancelLabel}</button>
        </div>
      </div>
      {viewing != null && photos && (
        <PhotoViewer photos={photos} start={viewing} title={d.title || "Original recipe"} onClose={() => setViewing(null)} />
      )}
    </form>
  );
}

function omit(o: Flags, keys: string[]): Flags {
  if (!keys.some((k) => k in o)) return o;
  const out = { ...o };
  keys.forEach((k) => delete out[k]);
  return out;
}

/** "Check: could be 1/2 or 1/4 cup" under a yellow field, with "Looks right" for when Claude's reading is correct. */
function UnsureNote({ id, note, onOk, className = "" }: { id: string; note?: string; onOk: () => void; className?: string }) {
  if (!note) return null;
  return (
    <div className={`mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 ${className}`}>
      <p id={id} className="min-w-0 flex-1 basis-56 text-sm text-[#7A5600]">
        <span aria-hidden>⚠ </span><strong>Check:</strong> {note}
      </p>
      <button type="button" onClick={onOk}
        className="tap shrink-0 rounded-lg border border-[#C99A00] bg-paper px-3 text-sm font-semibold text-[#7A5600] hover:bg-[#FFF4B8]">
        Looks right ✓
      </button>
    </div>
  );
}
