import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useBlocker, useNavigate, useParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import { pickableChapters } from "../../lib/chapters";
import { ChapterPicker } from "../../components/ChapterPicker";
import { DungeonDoorIcon } from "../../components/DungeonDoorIcon";
import { PhotoPickerButtons } from "../../components/PhotoPickerButton";
import { deleteFiles, photoDate, photoLinks, removeRecipePhoto } from "../../lib/photos";
import type { Chapter, Ingredient, RecipeRow, Step } from "../../lib/types";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { RatingsProvider } from "../ratings/RatingsProvider";
import { FamilyRatings } from "../ratings/FamilyRatings";
import { tidyIngredients } from "../../lib/units";
import { OriginFields } from "../passport/OriginFields";
import { WeeknightPicker } from "../../components/Weeknight";
import { cleanWeeknightTags } from "../../lib/weeknight";
import { askOrigin } from "../passport/api";
import { countryByCode } from "../passport/countries";
import { SourceFields } from "../../components/SourceFields";
import { draftOf, loadSource, mainSource, saveSource, type SourceDraft, type SourceRow } from "../../lib/recipeSource";
import { linkProblem } from "../../lib/sourceSite";

/*
 * Edit screen for one recipe: details, chapter, ingredients and method (add / remove / reorder),
 * notes, tags, the family's ratings, history and delete. Phone first: one column, a sticky Save bar,
 * and every control at least 44px.
 */

export function Component() {
  const { id } = useParams();
  const { profile } = useAuth();
  const [recipe, setRecipe] = useState<RecipeRow | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [r, ch, src] = await Promise.all([
        supabase.from("recipes").select("*").eq("id", id!).maybeSingle(),
        supabase.from("chapters").select("*").order("sort_order"),
        loadSource(id!).catch((e: Error) => e),
      ]);
      if (r.error || ch.error) return setError((r.error ?? ch.error)!.message);
      if (!r.data) return setError("That recipe isn't in the book any more.");
      if (src instanceof Error) return setError(src.message);
      setSources(src);
      setChapters((ch.data ?? []) as Chapter[]);
      setRecipe(r.data as RecipeRow);
    })();
  }, [id]);

  if (!canEdit(profile)) {
    return <p className="p-6">Only the book's owner or editors can edit recipes.</p>;
  }
  if (error) {
    return (
      <div className="p-6">
        <p role="alert" className="text-accent">{error}</p>
        <Link to="/book" className="btn-ghost mt-4">Back to the book</Link>
      </div>
    );
  }
  if (!recipe) return <p className="p-6 text-ink-soft">Opening the recipe…</p>;

  return (
    <RatingsProvider>
      <EditRecipe recipe={recipe} chapters={chapters} sources={sources} />
    </RatingsProvider>
  );
}

// ───────────── The form ─────────────

/** Rows carry a local key so a moved row keeps its inputs (and keyboard focus) with it. */
type Keyed<T> = T & { _k: number };
let nextKey = 1;
const keyed = <T,>(x: T): Keyed<T> => ({ ...x, _k: nextKey++ });
const unkey = <T,>({ _k, ...rest }: Keyed<T>) => rest as unknown as T;

interface Draft {
  title: string;
  chapter_id: string;
  servings: number | null;
  prep_min: number | null;
  cook_min: number | null;
  total_min: number | null;
  ingredients: Keyed<Ingredient>[];
  steps: Keyed<Step>[];
  notes: string;
  tags: string;
  origin_country: string | null;
  origin_label: string;
  weeknight_tags: string[];
}

const toNum = (v: string): number | null => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v))) || null);

function draftFrom(r: RecipeRow, chapters: Chapter[]): Draft {
  const filed = pickableChapters(chapters).some((c) => c.id === r.chapter_id);
  return {
    title: r.title,
    chapter_id: filed ? r.chapter_id! : "",
    servings: r.servings,
    prep_min: r.prep_min,
    cook_min: r.cook_min,
    total_min: r.total_min,
    ingredients: (r.ingredients ?? []).map(keyed),
    steps: (r.steps ?? []).map(keyed),
    notes: r.notes ?? "",
    tags: (r.tags ?? []).join(", "),
    origin_country: countryByCode(r.origin_country)?.code ?? null,
    origin_label: r.origin_label ?? "",
    weeknight_tags: cleanWeeknightTags(r.weeknight_tags),
  };
}

/** What would be saved — also used to tell whether anything changed. */
function toRow(d: Draft) {
  return {
    title: d.title.trim(),
    chapter_id: d.chapter_id || null,
    servings: d.servings,
    prep_min: d.prep_min,
    cook_min: d.cook_min,
    total_min: d.total_min,
    ingredients: tidyIngredients(d.ingredients
      .map(unkey)
      .filter((i) => i.item.trim())
      .map((i) => ({ ...i, item: i.item.trim(), qty: i.qty?.trim() || null, unit: i.unit?.trim() || null, prep: i.prep?.trim() || null }))),
    steps: d.steps
      .map(unkey)
      .filter((s) => s.text.trim())
      .map((s, i) => ({ ...s, n: i + 1, text: s.text.trim() })),
    notes: d.notes.trim() || null,
    tags: d.tags.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
    origin_country: d.origin_country,
    origin_label: d.origin_country ? d.origin_label.trim() || countryByCode(d.origin_country)?.name || null : null,
    weeknight_tags: cleanWeeknightTags(d.weeknight_tags),
  };
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

function EditRecipe({ recipe, chapters, sources }: { recipe: RecipeRow; chapters: Chapter[]; sources: SourceRow[] }) {
  const navigate = useNavigate();
  const [d, setD] = useState<Draft>(() => draftFrom(recipe, chapters));
  const initial = useMemo(() => JSON.stringify(toRow(draftFrom(recipe, chapters))), [recipe, chapters]);
  const [source, setSource] = useState<SourceDraft>(() => draftOf(mainSource(sources)));
  const sourceWas = draftOf(mainSource(sources));
  const sourceDirty = source.name.trim() !== sourceWas.name || source.link.trim() !== sourceWas.link;
  const dirty = JSON.stringify(toRow(d)) !== initial || sourceDirty;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmBanish, setConfirmBanish] = useState(false);
  const [banishing, setBanishing] = useState(false);
  const [reason, setReason] = useState("");
  const [inDungeon, setInDungeon] = useState(!!recipe.dungeon_at);
  // Set just before we navigate away on purpose (after saving or deleting) so the guard lets us go.
  const leaving = useRef(false);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((prev) => ({ ...prev, [k]: v }));
  const choices = pickableChapters(chapters);
  const wasInAutoChapter = !!recipe.chapter_id && !choices.some((c) => c.id === recipe.chapter_id);

  // Unsaved-changes guard: in-app navigation…
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname,
  );
  // …and closing or reloading the tab.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!dirty) {
      leaving.current = true;
      navigate(`/book/${recipe.id}`);
      return;
    }
    const row = toRow(d);
    if (!row.title) return setError("The recipe needs a title.");
    if (sourceDirty && linkProblem(source.link)) return document.getElementById("source-link")?.focus();
    // A new origin: the old fun fact goes, and a new one is looked up after saving.
    const newOrigin = row.origin_country !== (recipe.origin_country ?? null) || row.origin_label !== (recipe.origin_label ?? null);
    setSaving(true);
    setError(null);
    try {
      if (sourceDirty) await saveSource(recipe.id, source);
    } catch (e) {
      setSaving(false);
      return setError(`Couldn't save where it's from: ${(e as Error).message}`);
    }
    // .select().single() fails if no row was updated, e.g. when not allowed.
    const { error } = await supabase
      .from("recipes")
      .update(newOrigin ? { ...row, origin_fact: null, origin_fact_source: null } : row)
      .eq("id", recipe.id)
      .select("id")
      .single();
    setSaving(false);
    if (error) return setError(`Couldn't save: ${error.message}`);
    if (newOrigin && row.origin_country) void askOrigin(recipe.id, "fact");
    leaving.current = true;
    navigate(`/book/${recipe.id}`);
  }

  /** Send to the Dungeon: hides the recipe from the book but keeps everything. Unsaved edits are saved with it. */
  async function banish() {
    const row = dirty ? toRow(d) : {};
    if (dirty && !(row as ReturnType<typeof toRow>).title) {
      setConfirmBanish(false);
      return setError("The recipe needs a title.");
    }
    if (sourceDirty && linkProblem(source.link)) {
      setConfirmBanish(false);
      return document.getElementById("source-link")?.focus();
    }
    setBanishing(true);
    try {
      if (sourceDirty) await saveSource(recipe.id, source);
    } catch (e) {
      setBanishing(false);
      setConfirmBanish(false);
      return setError(`Couldn't save where it's from: ${(e as Error).message}`);
    }
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase
      .from("recipes")
      .update({ ...row, dungeon_at: new Date().toISOString(), dungeon_reason: reason.trim() || null, dungeon_by: auth.user?.id ?? null })
      .eq("id", recipe.id)
      .select("id")
      .single();
    setBanishing(false);
    if (error) {
      setConfirmBanish(false);
      return setError(`Couldn't send it to the Dungeon: ${error.message}`);
    }
    leaving.current = true;
    navigate("/dungeon", { replace: true });
  }

  async function resurrect() {
    setBanishing(true);
    const { error } = await supabase
      .from("recipes")
      .update({ dungeon_at: null, dungeon_reason: null, dungeon_by: null })
      .eq("id", recipe.id)
      .select("id")
      .single();
    setBanishing(false);
    if (error) return setError(`Couldn't resurrect it: ${error.message}`);
    setInDungeon(false);
  }

  async function deleteRecipe() {
    setDeleting(true);
    const { data, error } = await supabase.from("recipes").delete().eq("id", recipe.id).select("id, hero_image_path");
    if (error || !data?.length) {
      setDeleting(false);
      setConfirmDelete(false);
      return setError(`Couldn't delete: ${error?.message ?? "not allowed"}`);
    }
    // Its photo goes too (the row said which file it had at the moment it was deleted).
    const photo = (data[0] as { hero_image_path: string | null }).hero_image_path;
    if (photo) await deleteFiles([photo]);
    setDeleting(false);
    leaving.current = true;
    navigate("/book", { replace: true });
  }

  const setIng = (i: number, patch: Partial<Ingredient>) =>
    set("ingredients", d.ingredients.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setStep = (i: number, patch: Partial<Step>) => set("steps", d.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <form onSubmit={save} className="mx-auto w-full max-w-3xl px-4 pt-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-3xl font-semibold">Edit recipe</h2>
        <Link to={`/recipe/${recipe.id}/history`} className="btn-ghost">
          History
        </Link>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">{error}</p>
      )}

      {/* Details */}
      <Section title="Details">
        <div>
          <label className="label" htmlFor="title">Title</label>
          <input id="title" required className="field font-display text-xl" value={d.title}
            onChange={(e) => set("title", e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([["servings", "Serves"], ["prep_min", "Prep (min)"], ["cook_min", "Cook (min)"], ["total_min", "Total (min)"]] as const).map(
            ([k, label]) => (
              <div key={k}>
                <label className="label" htmlFor={k}>{label}</label>
                <input id={k} type="number" inputMode="numeric" min={0} className="field text-lg"
                  value={d[k] ?? ""} onChange={(e) => set(k, toNum(e.target.value))} />
              </div>
            ),
          )}
        </div>
        <div>
          <label className="label" htmlFor="tags">Tags (comma separated)</label>
          <input id="tags" className="field" placeholder="chicken, quick, kids" value={d.tags}
            onChange={(e) => set("tags", e.target.value)} />
        </div>
        <WeeknightPicker value={d.weeknight_tags} onChange={(v) => set("weeknight_tags", v)} times={d} />
        <OriginFields country={d.origin_country} label={d.origin_label}
          onChange={(country, label) => setD((prev) => ({ ...prev, origin_country: country, origin_label: label }))} />
      </Section>

      {/* "Our result" photo: saved straight away, separately from the Save button */}
      <Section title="Our result photo">
        <PhotoEditor recipe={recipe} onError={setError} />
      </Section>

      {/* Chapter */}
      <Section title="Chapter">
        <ChapterPicker chapters={choices} value={d.chapter_id} onChange={(id) => set("chapter_id", id)} allowNone />
        <p className="text-sm text-ink-soft">
          Family Favourites fills itself: every recipe the family rates 4★ or more on average shows there too.
          {wasInAutoChapter && " This recipe was filed under Family Favourites — pick its real chapter."}
        </p>
      </Section>

      {/* Ingredients */}
      <Section title="Ingredients">
        <ul className="space-y-3">
          {d.ingredients.map((ing, i) => (
            <li key={ing._k} className="grid grid-cols-[4.5rem_5.5rem_minmax(0,1fr)] gap-2 rounded-xl border border-rule bg-white/40 p-2 sm:grid-cols-[4.5rem_5.5rem_minmax(0,1.3fr)_minmax(0,1fr)_auto]">
              <input aria-label={`Quantity, ingredient ${i + 1}`} placeholder="Qty" className="field" value={ing.qty ?? ""}
                onChange={(e) => setIng(i, { qty: e.target.value || null })} />
              <input aria-label={`Unit, ingredient ${i + 1}`} placeholder="Unit" className="field" value={ing.unit ?? ""}
                onChange={(e) => setIng(i, { unit: e.target.value || null })} />
              <input aria-label={`Ingredient ${i + 1}`} placeholder="Ingredient" className="field" value={ing.item}
                onChange={(e) => setIng(i, { item: e.target.value })} />
              <input aria-label={`Preparation, ingredient ${i + 1}`} placeholder="Prep, e.g. diced" className="field col-span-2 sm:col-span-1"
                value={ing.prep ?? ""} onChange={(e) => setIng(i, { prep: e.target.value || null })} />
              <RowControls
                name={ing.item || `ingredient ${i + 1}`}
                first={i === 0}
                last={i === d.ingredients.length - 1}
                onUp={() => set("ingredients", move(d.ingredients, i, i - 1))}
                onDown={() => set("ingredients", move(d.ingredients, i, i + 1))}
                onRemove={() => set("ingredients", d.ingredients.filter((_, j) => j !== i))}
              />
            </li>
          ))}
        </ul>
        <button type="button" className="btn-ghost w-full sm:w-auto"
          onClick={() => set("ingredients", [...d.ingredients, keyed({ qty: null, unit: null, item: "", prep: null })])}>
          + Add ingredient
        </button>
      </Section>

      {/* Method */}
      <Section title="Method">
        <ol className="space-y-3">
          {d.steps.map((s, i) => (
            <li key={s._k} className="rounded-xl border border-rule bg-white/40 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent font-display text-lg font-semibold text-paper">
                  {i + 1}
                </span>
                <label className="flex items-center gap-2 text-sm text-ink-soft">
                  Timer (min)
                  <input type="number" inputMode="numeric" min={0} className="field w-20"
                    value={s.timer_sec != null ? Math.round(s.timer_sec / 60) : ""}
                    onChange={(e) => { const m = toNum(e.target.value); setStep(i, { timer_sec: m == null ? null : m * 60 }); }} />
                </label>
                <RowControls
                  className="ml-auto"
                  name={`step ${i + 1}`}
                  first={i === 0}
                  last={i === d.steps.length - 1}
                  onUp={() => set("steps", move(d.steps, i, i - 1))}
                  onDown={() => set("steps", move(d.steps, i, i + 1))}
                  onRemove={() => set("steps", d.steps.filter((_, j) => j !== i))}
                />
              </div>
              <label className="sr-only" htmlFor={`step-${s._k}`}>Step {i + 1}</label>
              <textarea id={`step-${s._k}`} rows={3} className="field mt-2 min-h-24 leading-relaxed"
                value={s.text} onChange={(e) => setStep(i, { text: e.target.value })} />
            </li>
          ))}
        </ol>
        <button type="button" className="btn-ghost w-full sm:w-auto"
          onClick={() => set("steps", [...d.steps, keyed({ n: d.steps.length + 1, text: "", timer_sec: null })])}>
          + Add step
        </button>
      </Section>

      {/* Credit */}
      <Section title="Where's it from?">
        <SourceFields value={source} onChange={setSource} hint="A small credit under the recipe's steps. Leave both empty for the family's own recipes." />
      </Section>

      {/* Notes */}
      <Section title="Family notes">
        <label htmlFor="notes" className="text-sm text-ink-soft">
          Tips, substitutions and serving ideas — one per line.
        </label>
        <textarea id="notes" rows={5} className="field min-h-32 leading-relaxed" value={d.notes}
          onChange={(e) => set("notes", e.target.value)} />
      </Section>

      {/* Ratings: saved straight away, separately from the Save button */}
      <Section title="Ratings">
        <p className="text-sm text-ink-soft">Stars and comments save as soon as you tap them.</p>
        <FamilyRatings recipeId={recipe.id} />
      </Section>

      {/* Dungeon (the friendly choice) and Delete (the permanent one) */}
      <Section title="Not a keeper?">
        {inDungeon ? (
          <div className="rounded-2xl border-2 border-[#4A3F5C]/30 bg-[#4A3F5C]/8 p-4">
            <p className="flex items-center gap-2 font-semibold text-ink">
              <DungeonDoorIcon className="size-6 text-[#4A3F5C]" /> This recipe is in the Dungeon
            </p>
            {recipe.dungeon_reason && <p className="mt-1 text-ink-soft">“{recipe.dungeon_reason}”</p>}
            <button type="button" className="btn-primary mt-3 w-full sm:w-auto" disabled={banishing} onClick={resurrect}>
              {banishing ? "Resurrecting…" : "Resurrect — put it back in the book"}
            </button>
          </div>
        ) : (
          <div className="rounded-2xl border-2 border-[#4A3F5C]/30 bg-[#4A3F5C]/8 p-4">
            <p className="text-ink">
              <strong>Send it to the Dungeon</strong> to hide it from the book. Its ingredients, notes, ratings, photos and
              history are all kept, and you can resurrect it any time.
            </p>
            <button type="button" className="btn mt-3 w-full gap-2 bg-[#4A3F5C] text-lg text-paper hover:bg-[#3A3149] sm:w-auto"
              onClick={() => setConfirmBanish(true)}>
              <DungeonDoorIcon className="size-6" /> Send to the Dungeon
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2">
          <button type="button" className="tap px-1 text-sm font-semibold text-[#B42318] underline underline-offset-4"
            onClick={() => setConfirmDelete(true)}>
            Delete this recipe forever
          </button>
          <span className="text-sm text-ink-soft">Removes it, its ratings, notes and history for everyone.</span>
        </div>
      </Section>

      {/* Sticky save bar */}
      <div className="sticky bottom-0 z-10 -mx-4 mt-8 flex items-center gap-3 border-t border-rule bg-paper/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:-mx-6 sm:px-6">
        <button type="submit" className="btn-primary flex-1 text-lg sm:flex-none sm:px-10" disabled={saving}>
          {saving ? "Saving…" : dirty ? "Save changes" : "Done"}
        </button>
        <Link to={`/book/${recipe.id}`} className="btn-ghost text-lg">Cancel</Link>
        {dirty && <span className="hidden text-sm text-ink-soft sm:inline">Unsaved changes</span>}
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete “${recipe.title}”?`}
          confirmLabel="Yes, delete forever"
          cancelLabel="Keep it"
          danger
          busy={deleting}
          onConfirm={deleteRecipe}
          onCancel={() => setConfirmDelete(false)}
        >
          <p className="font-semibold text-ink">Are you sure? This can't be undone.</p>
          <p>The recipe, the family's ratings and comments, its notes and its history will all be removed.</p>
        </ConfirmDialog>
      )}

      {confirmBanish && (
        <ConfirmDialog
          title={`Send “${recipe.title}” to the Dungeon?`}
          confirmLabel="Send to the Dungeon"
          cancelLabel="Cancel"
          busy={banishing}
          onConfirm={banish}
          onCancel={() => setConfirmBanish(false)}
        >
          <p>It disappears from the book, its chapter and Family Favourites. Everything is kept, and you can resurrect it from the Dungeon door at the end of the chapter tabs.</p>
          {dirty && <p className="font-semibold text-ink">Your unsaved changes will be saved too.</p>}
          <label htmlFor="dungeon-reason" className="label mt-2 block">Why? (optional)</label>
          <input id="dungeon-reason" className="field" maxLength={140} placeholder="e.g. Nomi: too spicy"
            value={reason} onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); banish(); } }} />
        </ConfirmDialog>
      )}

      {blocker.state === "blocked" && (
        <ConfirmDialog
          title="Leave without saving?"
          confirmLabel="Leave"
          cancelLabel="Keep editing"
          danger
          onConfirm={() => blocker.proceed()}
          onCancel={() => blocker.reset()}
        >
          <p>Your changes to this recipe haven't been saved.</p>
        </ConfirmDialog>
      )}
    </form>
  );
}

/** Add, Replace or Remove the "Our result" photo. Each change saves straight away. */
function PhotoEditor({ recipe, onError }: { recipe: RecipeRow; onError: (msg: string | null) => void }) {
  const [path, setPath] = useState(recipe.hero_image_path ?? null);
  const [at, setAt] = useState(recipe.hero_image_at ?? null);
  const [url, setUrl] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const current = { ...recipe, hero_image_path: path };

  useEffect(() => {
    if (!path || url) return;
    let live = true;
    void photoLinks([path]).then((l) => live && setUrl(l[path] ?? null));
    return () => {
      live = false;
    };
  }, [path, url]);

  const done = (p: { path: string; at: string; url: string }) => {
    setPath(p.path);
    setAt(p.at);
    setUrl(p.url);
    onError(null);
  };

  async function remove() {
    setRemoving(true);
    try {
      await removeRecipePhoto(current);
      setPath(null);
      setAt(null);
      setUrl(null);
      setConfirmRemove(false);
    } catch (e) {
      setConfirmRemove(false);
      onError((e as Error).message);
    } finally {
      setRemoving(false);
    }
  }

  const BTN = "btn-ghost flex-1 gap-2 text-lg sm:flex-none";
  return (
    <>
      <p className="text-sm text-ink-soft">
        A photo of how ours turned out. It saves as soon as you pick it, and is shrunk first so it uploads quickly.
      </p>
      {path ? (
        <div className="space-y-3">
          <figure className="max-w-md">
            <div className="aspect-[4/3] overflow-hidden rounded-xl border border-rule bg-paper-deep">
              {url && <img src={url} alt={`Our ${recipe.title}`} className="size-full object-cover" />}
            </div>
            <figcaption className="pt-1 text-xs text-ink-soft">
              <span className="font-semibold tracking-wider text-cook uppercase">Our result</span>
              {at && <> · {photoDate(at)}</>}
            </figcaption>
          </figure>
          <p className="text-sm font-semibold text-ink">Replace it with:</p>
          <PhotoPickerButtons recipe={current} onDone={done} look="row" cameraLabel="Take new photo" />
          <button type="button" className={`${BTN} text-[#B42318]`} onClick={() => setConfirmRemove(true)}>
            Remove photo
          </button>
        </div>
      ) : (
        <div className="max-w-md">
          <PhotoPickerButtons recipe={current} onDone={done} look="big" />
        </div>
      )}
      {confirmRemove && (
        <ConfirmDialog
          title="Remove the photo?"
          confirmLabel="Remove photo"
          cancelLabel="Keep it"
          danger
          busy={removing}
          onConfirm={remove}
          onCancel={() => setConfirmRemove(false)}
        >
          <p>The photo is deleted from the book. You can add a new one any time.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8 space-y-3">
      <h3 className="border-b-2 border-accent pb-1 text-2xl font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const CONTROL = "tap grid place-items-center rounded-lg border border-rule bg-paper text-xl text-ink hover:bg-paper-deep disabled:opacity-30";

function RowControls({ name, first, last, onUp, onDown, onRemove, className = "" }: {
  name: string;
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
  className?: string;
}) {
  return (
    <div className={`col-start-3 flex justify-end gap-1.5 sm:col-start-auto ${className}`}>
      <button type="button" className={CONTROL} aria-label={`Move ${name} up`} disabled={first} onClick={onUp}>↑</button>
      <button type="button" className={CONTROL} aria-label={`Move ${name} down`} disabled={last} onClick={onDown}>↓</button>
      <button type="button" className={`${CONTROL} text-[#B42318]`} aria-label={`Remove ${name}`} onClick={onRemove}>✕</button>
    </div>
  );
}
