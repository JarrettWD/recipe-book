import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { Chapter, Extraction } from "../../lib/types";
import { ReviewForm, type Draft } from "./ReviewForm";
import { pickableChapters } from "../../lib/chapters";
import { PhotoError } from "../../lib/photos";
import { MAX_SCANS, readRecipeFromPhotos, uploadRecipePhotos, type Scan, type ScanProgress } from "../../lib/recipeScans";
import { copyText } from "../../lib/copyText";
import { PdfImport, FamilyTick } from "./PdfImport";
import { isPdf, MAX_PDF_MB, originRow } from "../../lib/pdfImport";
import { askOrigin } from "../passport/api";
import { tidyExtraction, tidyIngredients } from "../../lib/units";
import { takeShared } from "../../lib/shared";
import { cleanWeeknightTags } from "../../lib/weeknight";
import { sourceRow } from "../../lib/recipeSource";
import { credits } from "../../lib/sourceSite";

const FAMILY_KEY = "recipe-import-family";

/** A photo picked for reading, with a local preview. */
interface Picked {
  id: string;
  file: File;
  preview: string;
}

type PhotoJob =
  | { kind: "idle" }
  | { kind: "working"; progress: ScanProgress; startedAt: number }
  | { kind: "failed"; message: string; details: string };

/** What the review form is showing: from a link, from pasted text, or from photos. */
type Origin =
  | { kind: "url"; url: string }
  /** `link`: the page that couldn't be read, which this was pasted or photographed from */
  | { kind: "text"; text: string; family: boolean; link: string }
  | { kind: "photo"; scans: Scan[]; family: boolean; link: string };

/** Why a link or pasted text couldn't be read. */
interface ReadProblem {
  message: string;
  /** The page is fine, it just has no recipe text */
  noRecipe?: boolean;
  /** The website doesn't let the app read it (or isn't answering): paste or photograph it instead */
  blocked?: boolean;
  video?: { url: string; title: string; creator: string } | null;
  /** Its description was read (no recipe), YouTube wouldn't show it, or the video is gone */
  videoState?: "read" | "unread" | "gone" | null;
}

/** Reads a link or pasted text with Claude; gives the recipe, or a friendly reason why not. */
async function extract(body: { url: string } | { text: string; family: boolean }): Promise<{ data?: Extraction; problem?: ReadProblem }> {
  const { data, error } = await supabase.functions.invoke<Extraction>("extract-recipe", { body });
  if (!error) return data ? { data } : { problem: { message: "Nothing came back. Please try again." } };
  // The function returns { error: "friendly message", ... } with a non-200 status.
  const ctx = (error as { context?: Response }).context;
  const b = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) : null;
  return {
    problem: {
      message: b?.error ?? error.message,
      noRecipe: b?.code === "no_recipe",
      blocked: b?.code === "blocked",
      video: b?.video,
      videoState: b?.video_state,
    },
  };
}

export function Component() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<"idle" | "reading" | "reading-text" | "saving">("idle");
  const [linkProblem, setLinkProblem] = useState<ReadProblem | null>(null);
  /** The last link that couldn't be read, and that link once it's carried over to pasted text or photos */
  const [failedLink, setFailedLink] = useState("");
  const [carried, setCarried] = useState("");
  const [pasted, setPasted] = useState("");
  const [textProblem, setTextProblem] = useState<ReadProblem | null>(null);
  const pasteBox = useRef<HTMLTextAreaElement>(null);
  const photoSection = useRef<HTMLElement>(null);
  const choosePhotos = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<Extraction | null>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);

  const [picked, setPicked] = useState<Picked[]>([]);
  const [pickNote, setPickNote] = useState<string | null>(null);
  const [job, setJob] = useState<PhotoJob>({ kind: "idle" });
  /** Photos already uploaded for the current selection (so "Try again" only re-reads them). */
  const uploaded = useRef<{ scans: Scan[]; log: string[] } | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const [pdf, setPdf] = useState<{ file: File; key: number } | null>(null);
  const [pdfNote, setPdfNote] = useState<string | null>(null);
  // The family tick is remembered on this device.
  const [family, setFamilyState] = useState(() => {
    try { return localStorage.getItem(FAMILY_KEY) === "1"; } catch { return false; }
  });
  const setFamily = (v: boolean) => {
    setFamilyState(v);
    try { localStorage.setItem(FAMILY_KEY, v ? "1" : "0"); } catch { /* private mode */ }
  };
  const reviewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Family Favourites fills itself from ratings, so it isn't offered as a chapter to file in.
    supabase
      .from("chapters")
      .select("*")
      .order("sort_order")
      .then(({ data }) => setChapters(pickableChapters((data as Chapter[]) ?? [])));
  }, []);

  // Free the previews when leaving the page.
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  useEffect(() => () => pickedRef.current.forEach((p) => URL.revokeObjectURL(p.preview)), []);

  // A link that came with the address (from "Try something new"): show it, and wait for a tap on "Import".
  // Anyone can make such a link, so opening one must never read a page or use up an import by itself.
  const location = useLocation();
  const [offered, setOffered] = useState<string | null>(null);
  // From the "Not in the book yet" wish list: the recipe that's saved next grants this wish.
  const [wish, setWish] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const dish = params.get("wish")?.trim().slice(0, 80);
    if (!dish || !canEdit(profile)) return;
    setWish(dish);
    if (!params.get("url")) navigate("/import", { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);
  useEffect(() => {
    const link = new URLSearchParams(location.search).get("url")?.trim();
    if (!link || !canEdit(profile)) return;
    navigate("/import", { replace: true });
    if (/^https?:\/\/\S+$/i.test(link) && URL.canParse(link)) setOffered(new URL(link).href);
    else setSharedNote("That link isn't a web page we can read. Paste the recipe's link below instead.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  // Something shared from another app (Android's Share menu): a PDF, photos or a link.
  const [sharedNote, setSharedNote] = useState<string | null>(null);
  const tookShare = useRef(false);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const shared = params.get("shared");
    if (!shared || tookShare.current) return;
    tookShare.current = true;
    navigate("/import", { replace: true });
    if (shared === "failed") {
      setSharedNote(`Couldn't receive what was shared: ${params.get("why") ?? "unknown reason"}`);
      return;
    }
    takeShared()
      .then((s) => {
        if (!s) return setSharedNote("Nothing came through from the share. Try sharing it again.");
        const pdfFile = s.files.find(isPdf);
        const photos = s.files.filter((f) => !isPdf(f) && (f.type.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name)));
        if (pdfFile) {
          pickPdf([pdfFile]);
          setSharedNote(`Shared PDF: ${pdfFile.name}${s.files.length > 1 ? " (only the first PDF is read)" : ""}`);
        } else if (photos.length) {
          addFiles(photos);
          setSharedNote(`Shared ${photos.length === 1 ? "photo" : `${photos.length} photos`} — check ${photos.length === 1 ? "it" : "them"} below, then tap “Read recipe”.`);
        } else if (s.link) {
          setUrl(s.link);
          setSharedNote("Shared link — tap “Read recipe” to read it.");
        } else {
          setSharedNote("That share had no PDF, photo or link in it.");
        }
      })
      .catch((e) => setSharedNote(`Couldn't receive what was shared: ${(e as Error).message}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  if (!canEdit(profile)) {
    return <p className="p-6">Only the book's owner or editors can import recipes.</p>;
  }

  const photoBusy = job.kind === "working";
  const busy = status !== "idle" || photoBusy || !!pdf;

  function pickPdf(list: FileList | File[] | null) {
    const file = list?.[0];
    if (!file) return;
    if (!isPdf(file)) return setPdfNote("That isn't a PDF. Choose a file ending in .pdf.");
    if (file.size > MAX_PDF_MB * 1024 * 1024) {
      return setPdfNote(`That PDF is ${(file.size / 1024 / 1024).toFixed(0)} MB — the most it can read is ${MAX_PDF_MB} MB. Try saving fewer pages, or a smaller copy.`);
    }
    setPdfNote(null);
    setError(null);
    setExtraction(null);
    setPdf({ file, key: Date.now() });
  }

  function showReview(data: Extraction, from: Origin) {
    setOrigin(from);
    setExtraction(tidyExtraction(data));
    requestAnimationFrame(() => reviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  async function readRecipe(e?: FormEvent, link = url) {
    e?.preventDefault();
    setError(null);
    setLinkProblem(null);
    setTextProblem(null);
    setExtraction(null);
    setCarried("");
    setStatus("reading");
    const { data, problem } = await extract({ url: link.trim() });
    setStatus("idle");
    if (problem) {
      setLinkProblem(problem);
      setFailedLink(link.trim());
    }
    if (data) showReview(data, { kind: "url", url: link.trim() });
  }

  async function readText(e: FormEvent) {
    e.preventDefault();
    const text = pasted.trim();
    if (!text) return;
    // Just a link: read the page it goes to.
    if (/^https?:\/\/\S+$/i.test(text)) {
      setUrl(text);
      return readRecipe(undefined, text);
    }
    setError(null);
    setLinkProblem(null);
    setTextProblem(null);
    setExtraction(null);
    setStatus("reading-text");
    const { data, problem } = await extract({ text, family });
    setStatus("idle");
    if (problem) setTextProblem(problem);
    if (data) showReview(data, { kind: "text", text, family, link: carried });
  }

  /** From a link that couldn't be read: its page stays the recipe's source. It isn't the family's own, whatever was ticked last time. */
  function carryLink() {
    setCarried(failedLink);
    setFamilyState(false);
  }

  function goToPaste() {
    carryLink();
    pasteBox.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    pasteBox.current?.focus({ preventScroll: true });
  }

  function goToPhotos() {
    carryLink();
    photoSection.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    choosePhotos.current?.focus({ preventScroll: true });
  }

  // ── Photos ──
  function addFiles(list: FileList | File[] | null) {
    const files = [...(list ?? [])].filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name));
    if (!files.length) return;
    const room = MAX_SCANS - picked.length;
    const add = files.slice(0, Math.max(0, room));
    setPickNote(files.length > room ? `Up to ${MAX_SCANS} photos per recipe — ${room > 0 ? `only the first ${room} ${room === 1 ? "was" : "were"} added` : "remove one to add another"}.` : null);
    if (!add.length) return;
    uploaded.current = null;
    setJob({ kind: "idle" });
    setPicked((cur) => [...cur, ...add.map((file) => ({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file) }))]);
  }

  function removePhoto(id: string) {
    const p = picked.find((x) => x.id === id);
    if (p) URL.revokeObjectURL(p.preview);
    uploaded.current = null;
    setPickNote(null);
    setJob({ kind: "idle" });
    setPicked((cur) => cur.filter((x) => x.id !== id));
  }

  async function readPhotos() {
    if (!profile || !picked.length) return;
    setError(null);
    setExtraction(null);
    const startedAt = performance.now();
    const progress = (p: ScanProgress) => setJob({ kind: "working", progress: p, startedAt });
    try {
      if (!uploaded.current) {
        progress({ stage: "reading", photo: 1, of: picked.length });
        uploaded.current = await uploadRecipePhotos(picked.map((p) => p.file), profile.household_id, progress);
      }
      const { scans, log } = uploaded.current;
      setJob({ kind: "working", progress: { stage: "extracting" }, startedAt: performance.now() });
      const { extraction: data, ms } = await readRecipeFromPhotos(scans, log);
      console.info(`Recipe read from ${scans.length} photo(s): ${log.join(" | ")} | reading the recipe ${(ms / 1000).toFixed(1)} s`);
      setJob({ kind: "idle" });
      showReview(data, { kind: "photo", scans, family, link: carried });
    } catch (e) {
      const err = e instanceof PhotoError ? e : new PhotoError(String((e as Error)?.message ?? e));
      setJob({ kind: "failed", message: err.message, details: err.details });
    }
  }

  async function save(draft: Draft) {
    if (!profile || !extraction || !origin) return;
    if (!chapters.some((c) => c.id === draft.chapter_id)) return setError("Pick a chapter before saving.");
    setStatus("saving");
    setError(null);
    const { data: recipe, error: recipeErr } = await supabase
      .from("recipes")
      .insert({
        household_id: profile.household_id,
        chapter_id: draft.chapter_id,
        title: draft.title.trim(),
        servings: draft.servings,
        prep_min: draft.prep_min,
        cook_min: draft.cook_min,
        total_min: draft.total_min,
        ingredients: tidyIngredients(draft.ingredients.filter((i) => i.item.trim())),
        steps: draft.steps.filter((s) => s.text.trim()).map((s, i) => ({ ...s, n: i + 1 })),
        tags: draft.tags,
        notes: draft.notes.trim() || null,
        ...originRow(draft),
        weeknight_tags: cleanWeeknightTags(draft.weeknight_tags),
        created_by: profile.id,
      })
      .select("id")
      .single();
    if (recipeErr || !recipe) {
      setStatus("idle");
      setError(`Couldn't save the recipe: ${recipeErr?.message ?? "unknown error"}`);
      return;
    }
    if (draft.origin_country) void askOrigin(recipe.id, "fact"); // its fun fact, in the background
    // Keep where it came from: the link (and its video), or every photo of the original card (in order).
    // Pasted text and photos also have the credit from "Where's it from?".
    const credit = draft.source && sourceRow(draft.source);
    const rows: Record<string, unknown>[] =
      origin.kind === "url"
        ? [{
            recipe_id: recipe.id,
            kind: "url",
            url: origin.url,
            raw_extraction: extraction,
            confidence: extraction.extraction_method === "json-ld" ? 0.9 : 0.7,
          },
          ...(extraction.video && extraction.video.url !== origin.url
            ? [{ recipe_id: recipe.id, kind: "url", url: extraction.video.url, raw_extraction: null, confidence: 0.7 }]
            : [])]
        : origin.kind === "text" ? []
        : origin.scans.map((s, i) => ({
            recipe_id: recipe.id,
            kind: "photo",
            storage_path: s.path,
            page_range: `${i + 1}/${origin.scans.length}`,
            raw_extraction: i === 0 ? extraction : null,
            confidence: extraction.uncertain?.length ? 0.6 : 0.85,
          }));
    if (credit) rows.push({ recipe_id: recipe.id, ...credit });
    const { error: sourceErr } = rows.length ? await supabase.from("recipe_sources").insert(rows) : { error: null };
    setStatus("idle");
    if (sourceErr) {
      setError(
        origin.kind !== "photo"
          ? `Recipe saved, but its source link wasn't: ${sourceErr.message}`
          : `Recipe saved, but the original photos weren't linked to it: ${sourceErr.message}`,
      );
      return;
    }
    if (wish) {
      const { error } = await supabase.rpc("grant_wish", { p_dish: wish, p_recipe: recipe.id });
      if (error) console.warn("The wish list wasn't updated:", error.message);
    }
    navigate(`/book/${recipe.id}`);
  }

  const reviewKey = origin?.kind === "photo" ? origin.scans[0]?.path : origin?.kind === "url" ? origin.url : origin?.text;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <h2 className="text-3xl font-semibold">Import a recipe</h2>
      <p className="mt-1 text-ink-soft">
        From a web link, from text you paste in, from photos of a printed recipe, a cookbook page or a family recipe card, or from a PDF of
        one recipe or a whole family book. You'll check everything before it goes in the book.
      </p>
      {sharedNote && (
        <p role="status" className="mt-3 rounded-lg border border-rule bg-paper-deep/60 p-3 font-semibold">
          <span aria-hidden>📥 </span>{sharedNote}
        </p>
      )}

      {wish && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border-2 border-[#C9A227]/60 bg-[#FFF3C4] p-3">
          <p className="min-w-0 flex-1 text-lg break-words">💭 For the wish list: <strong>{wish}</strong>. When you save a recipe here from a link, text or photos, it comes off the list.</p>
          <button type="button" className="tap h-12 rounded-full border-2 border-ink/15 bg-white px-4 font-semibold hover:bg-paper-deep" onClick={() => setWish(null)}>Not for a wish</button>
        </div>
      )}
      {offered && (
        <section aria-labelledby="offered" className="mt-4 rounded-2xl border-2 border-accent/50 bg-white/60 p-4">
          <h3 id="offered" className="text-xl font-semibold">Import this recipe?</h3>
          <p className="mt-1 text-lg font-semibold">{new URL(offered).hostname.replace(/^www\./, "")}</p>
          <p className="max-h-28 overflow-y-auto break-all text-ink-soft">{offered}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn-primary min-h-14 flex-1 text-lg sm:flex-none sm:px-10" disabled={busy}
              onClick={() => { setUrl(offered); setOffered(null); void readRecipe(undefined, offered); }}>
              Import
            </button>
            <button type="button" className="btn-ghost min-h-14 px-6 text-lg" onClick={() => setOffered(null)}>Not now</button>
          </div>
        </section>
      )}

      <div className="mt-5 grid gap-4 lg:grid-cols-2 lg:gap-6">
        <div className="space-y-4 lg:space-y-6">
        {/* From a link */}
        <section aria-labelledby="from-link" className="rounded-xl border border-rule bg-paper-deep/40 p-4">
          <h3 id="from-link" className="text-xl font-semibold">From a web link</h3>
          <form onSubmit={readRecipe} className="mt-3 flex flex-col gap-3 sm:flex-row lg:flex-col xl:flex-row">
            <label htmlFor="url" className="sr-only">Recipe link</label>
            <input
              id="url"
              type="url"
              inputMode="url"
              required
              placeholder="https://www.example.com/beef-stew/"
              className="field min-h-12 flex-1 text-lg"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <button type="submit" className="btn-primary min-h-12 text-lg" disabled={busy}>
              {status === "reading" ? "Reading recipe…" : "Read recipe"}
            </button>
          </form>
          {status === "reading" && (
            <p className="mt-3 text-ink-soft" role="status">
              Reading the page and rewriting the method — this usually takes 10–40 seconds. If the recipe is only in a
              YouTube video, it checks the video's description too.
            </p>
          )}
          {linkProblem && <Problem problem={linkProblem} onPaste={goToPaste} onPhotos={goToPhotos} />}
        </section>

        {/* From pasted text */}
        <section aria-labelledby="from-text" className="rounded-xl border border-rule bg-paper-deep/40 p-4">
          <h3 id="from-text" className="text-xl font-semibold">Paste text</h3>
          <form onSubmit={readText} className="mt-1">
            <label htmlFor="pasted" className="block text-ink-soft">
              Copied from anywhere: a video description, an email, a text from Grandma.
            </label>
            <textarea
              id="pasted"
              ref={pasteBox}
              rows={6}
              maxLength={30000}
              className="field mt-2 min-h-36 text-lg leading-snug"
              placeholder="Paste the whole recipe here"
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
            />
            {carried && <CarriedLink link={carried} onRemove={() => setCarried("")} />}
            <div className="mt-3">
              <FamilyTick checked={family} onChange={setFamily} disabled={busy} />
            </div>
            <div className="mt-3 flex gap-2">
              <button type="submit" className="btn-primary min-h-12 flex-1 text-lg sm:flex-none" disabled={busy || !pasted.trim()}>
                {status === "reading-text" ? "Reading recipe…" : "Read recipe"}
              </button>
              {pasted && (
                <button type="button" className="btn-ghost min-h-12 text-lg" disabled={busy} onClick={() => { setPasted(""); setTextProblem(null); }}>Clear</button>
              )}
            </div>
          </form>
          {status === "reading-text" && (
            <p className="mt-3 text-ink-soft" role="status">Turning it into a recipe — this usually takes 10–40 seconds.</p>
          )}
          {textProblem && <Problem problem={textProblem} />}
        </section>
        </div>

        {/* From photos */}
        <section ref={photoSection} aria-labelledby="from-photo" className="scroll-mt-20 rounded-xl border border-rule bg-paper-deep/40 p-4">
          <h3 id="from-photo" className="text-xl font-semibold">From a photo or PDF</h3>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
            <button type="button" disabled={busy || picked.length >= MAX_SCANS} onClick={() => camera.current?.click()}
              className="tap flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-rule bg-paper px-2 text-center text-lg leading-tight font-semibold hover:bg-paper-deep disabled:opacity-50">
              <span aria-hidden className="text-2xl">📷</span> Take photo of a recipe
            </button>
            <button ref={choosePhotos} type="button" disabled={busy || picked.length >= MAX_SCANS} onClick={() => gallery.current?.click()}
              className="tap flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-rule bg-paper px-2 text-center text-lg leading-tight font-semibold hover:bg-paper-deep disabled:opacity-50">
              <span aria-hidden className="text-2xl">🖼</span> Choose photos
            </button>
            <button type="button" disabled={busy || picked.length > 0} onClick={() => pdfInput.current?.click()}
              className="tap col-span-2 flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-rule bg-paper px-2 text-center text-lg leading-tight font-semibold hover:bg-paper-deep disabled:opacity-50 sm:col-span-1 lg:col-span-2 xl:col-span-1">
              <span aria-hidden className="text-2xl">📄</span> Choose PDF
            </button>
          </div>
          <input ref={pdfInput} type="file" accept="application/pdf,.pdf" hidden tabIndex={-1}
            aria-label="Choose a PDF of recipes" onChange={(e) => { pickPdf(e.currentTarget.files); e.currentTarget.value = ""; }} />
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden tabIndex={-1}
            aria-label="Take a photo of a recipe" onChange={(e) => { addFiles(e.currentTarget.files); e.currentTarget.value = ""; }} />
          <input ref={gallery} type="file" accept="image/*" multiple hidden tabIndex={-1}
            aria-label="Choose photos of a recipe" onChange={(e) => { addFiles(e.currentTarget.files); e.currentTarget.value = ""; }} />
          <p className="mt-2 text-sm text-ink-soft">
            Up to {MAX_SCANS} photos of one recipe — e.g. the front and back of a card, or two cookbook pages. Lay it flat
            in good light and fill the picture. Or a PDF of one recipe or a whole book, up to {MAX_PDF_MB} MB.
          </p>
          {carried && !pdf && <CarriedLink link={carried} onRemove={() => setCarried("")} />}
          {!pdf && (
            <div className="mt-3">
              <FamilyTick checked={family} onChange={setFamily} />
            </div>
          )}
          {pickNote && <p className="mt-2 text-sm font-semibold text-[#B42318]" role="status">{pickNote}</p>}
          {pdfNote && <p className="mt-2 text-sm font-semibold text-[#B42318]" role="status">{pdfNote}</p>}

          {picked.length > 0 && (
            <>
              <ul className="mt-3 flex flex-wrap gap-3" aria-label="Photos to read">
                {picked.map((p, i) => (
                  <li key={p.id} className="relative">
                    <Thumb src={p.preview} label={`Photo ${i + 1}`} />
                    <span className="absolute bottom-1 left-1 grid size-6 place-items-center rounded-full bg-ink text-sm font-semibold text-paper">{i + 1}</span>
                    <button type="button" disabled={photoBusy} onClick={() => removePhoto(p.id)} aria-label={`Remove photo ${i + 1}`}
                      className="absolute -top-2 -right-2 grid size-11 place-items-center rounded-full disabled:opacity-40">
                      <span aria-hidden className="grid size-8 place-items-center rounded-full bg-ink text-base font-bold text-paper shadow">✕</span>
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn-primary mt-4 w-full text-lg sm:w-auto" disabled={busy} onClick={readPhotos}>
                {photoBusy ? "Reading…" : `Read recipe from ${picked.length === 1 ? "photo" : `${picked.length} photos`}`}
              </button>
            </>
          )}
          {job.kind !== "idle" && <PhotoJobPanel job={job} onRetry={readPhotos} onDismiss={() => setJob({ kind: "idle" })} />}
        </section>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">
          {error}
        </p>
      )}

      {pdf && profile && (
        <PdfImport
          key={pdf.key}
          file={pdf.file}
          family={family}
          onFamilyChange={setFamily}
          chapters={chapters}
          profile={profile}
          onClose={() => setPdf(null)}
        />
      )}

      <div ref={reviewRef} className="scroll-mt-20">
        {extraction && origin && (
          <ReviewForm
            key={reviewKey}
            extraction={extraction}
            sourceUrl={origin.kind === "url" ? origin.url : undefined}
            pasted={origin.kind === "text" ? origin : undefined}
            photos={origin.kind === "photo" ? origin.scans.map((s) => s.url) : undefined}
            credit={origin.kind === "url" ? undefined : origin}
            chapters={chapters}
            saving={status === "saving"}
            onSave={save}
            onCancel={() => setExtraction(null)}
          />
        )}
      </div>
    </div>
  );
}

/** Why nothing was read. A blocked website, or a page without recipe text, gets a friendly card with what to do next. */
function Problem({ problem, onPaste, onPhotos }: { problem: ReadProblem; onPaste?: () => void; onPhotos?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // Braces matter: newer browsers return a promise here, which React would take for a clean-up function.
  useEffect(() => {
    box.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [problem]);
  if (problem.blocked) {
    return (
      <div ref={box} role="alert" className="mt-4 scroll-my-4 rounded-2xl border-2 border-[#E3B04B] bg-[#FFF8E6] p-4">
        <p className="text-lg leading-snug font-semibold"><span aria-hidden>🚧 </span>{problem.message}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {onPaste && <button type="button" className="btn-primary min-h-12 flex-1 text-lg whitespace-nowrap" onClick={onPaste}>Paste text</button>}
          {onPhotos && <button type="button" className="btn-primary min-h-12 flex-1 text-lg whitespace-nowrap" onClick={onPhotos}>Photo import</button>}
        </div>
      </div>
    );
  }
  if (!problem.noRecipe) {
    return <div ref={box} role="alert" className="mt-3 rounded-lg bg-accent/10 p-3 text-accent">{problem.message}</div>;
  }
  const { video } = problem;
  return (
    <div ref={box} role="alert" className="mt-4 scroll-my-4 rounded-2xl border-2 border-[#E3B04B] bg-[#FFF8E6] p-4">
      <p className="text-lg leading-snug font-semibold"><span aria-hidden>🎬 </span>{problem.message}</p>
      <p className="mt-1 text-ink-soft">
        {problem.videoState === "unread" && video ? (
          <>
            {video.title ? <>The video is “{video.title}”{video.creator && ` by ${video.creator}`}. </> : "There's a video on the page. "}
            Open it, tap “more” under its title, copy the description, then paste it here.
          </>
        ) : (
          <>
            {problem.videoState === "read" && video && <>We looked at “{video.title}”{video.creator && ` by ${video.creator}`}, but its description has no recipe either. </>}
            {problem.videoState === "gone" && "The video is private or has been removed from YouTube. "}
            If you find the recipe written down somewhere, copy it and paste it in.
          </>
        )}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {onPaste && <button type="button" className="btn-primary min-h-12 flex-1 text-lg whitespace-nowrap" onClick={onPaste}>Paste text instead</button>}
        {video && (
          <a href={video.url} target="_blank" rel="noopener noreferrer" className="btn-ghost min-h-12 flex-1 text-lg whitespace-nowrap">
            <span aria-hidden>▶</span> Watch the video
          </a>
        )}
      </div>
    </div>
  );
}

/** The page a failed link import was for: it becomes the source of what's pasted or photographed next. */
function CarriedLink({ link, onRemove }: { link: string; onRemove: () => void }) {
  const name = credits([{ kind: "url", url: link }])[0]?.name ?? link;
  return (
    <p className="mt-3 flex items-center gap-2 rounded-lg border border-rule bg-paper pl-3 text-sm">
      <span className="min-w-0 flex-1 truncate" title={link}>Source: <strong>{name}</strong></span>
      <button type="button" className="tap grid min-w-11 place-items-center font-bold" aria-label={`Don't use ${name} as the source`} onClick={onRemove}>✕</button>
    </p>
  );
}

/** A picked photo's preview; phones' HEIC files may not preview, so they show a plain tile. */
function Thumb({ src, label }: { src: string; label: string }) {
  const [broken, setBroken] = useState(false);
  return broken ? (
    <div className="grid size-24 place-items-center rounded-lg border border-rule bg-paper text-center text-sm text-ink-soft">{label}</div>
  ) : (
    <img src={src} alt={label} onError={() => setBroken(true)} className="size-24 rounded-lg border border-rule object-cover" />
  );
}

const STEPS = [
  ["reading", "Reading photo"],
  ["shrinking", "Shrinking"],
  ["uploading", "Uploading"],
  ["extracting", "Reading the recipe"],
] as const;

/** Each step with a tick, the photo count and upload %, and seconds while Claude reads; or the real error. */
function PhotoJobPanel({ job, onRetry, onDismiss }: {
  job: Exclude<PhotoJob, { kind: "idle" }>;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    if (job.kind !== "working" || job.progress.stage !== "extracting") return;
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [job]);

  if (job.kind === "failed") {
    return (
      <div role="alert" className="mt-4 rounded-2xl bg-ink p-4 text-paper">
        <p className="font-semibold">{job.message}</p>
        {job.details && (
          <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-paper/10 p-2 text-xs whitespace-pre-wrap text-paper/80">{job.details}</pre>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="tap flex-1 rounded-xl bg-paper px-4 font-semibold text-ink" onClick={onRetry}>Try again</button>
          <button type="button" className="tap rounded-xl border border-paper/40 px-4 font-semibold"
            onClick={async () => { await copyText(`${job.message}\n\n${job.details}`); setCopied(true); }}>
            {copied ? "Copied ✓" : "Copy details"}
          </button>
          <button type="button" className="tap rounded-xl border border-paper/40 px-4 font-semibold" onClick={onDismiss}>OK</button>
        </div>
      </div>
    );
  }

  const p = job.progress;
  const at = STEPS.findIndex(([k]) => k === p.stage);
  const seconds = Math.floor((performance.now() - job.startedAt) / 1000);
  return (
    <div role="status" aria-live="polite" className="mt-4 rounded-2xl bg-ink p-4 text-paper">
      <ol className="space-y-1.5">
        {STEPS.map(([key, label], i) => {
          const state = at > i ? "done" : at === i ? "now" : "later";
          return (
            <li key={key} className={`flex items-center gap-2 ${state === "later" ? "text-paper/45" : ""}`}>
              <span aria-hidden className="grid size-5 shrink-0 place-items-center">
                {state === "done" ? "✓" : state === "now" ? (
                  <span className="size-4 animate-spin rounded-full border-2 border-paper border-t-transparent" />
                ) : "·"}
              </span>
              <span className="font-semibold">
                {label}{state === "now" ? "…" : ""}
                {state === "now" && p.of && p.of > 1 && <span className="font-normal text-paper/75"> (photo {p.photo} of {p.of})</span>}
              </span>
              {state === "now" && key === "uploading" && (
                <span className="ml-auto tabular-nums">
                  {p.attempt === 2 && <span className="mr-2 text-paper/70">retrying</span>}
                  {p.percent ?? 0}%
                </span>
              )}
              {state === "now" && key === "extracting" && <span className="ml-auto tabular-nums text-paper/75">{seconds} s</span>}
            </li>
          );
        })}
      </ol>
      {p.stage === "uploading" && (
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-paper/20" aria-hidden>
          <div className="h-full rounded-full bg-paper transition-[width]" style={{ width: `${p.percent ?? 0}%` }} />
        </div>
      )}
      {p.stage === "extracting" && (
        <p className="mt-2 text-sm text-paper/80">Claude is reading the recipe — usually 20–60 seconds, longer for handwriting.</p>
      )}
    </div>
  );
}
