import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import type { Chapter, Extraction } from "../../lib/types";
import { ReviewForm, type Draft } from "./ReviewForm";
import { PhotoError } from "../../lib/photos";
import { PdfReader } from "../../lib/pdfImages";
import { copyText } from "../../lib/copyText";
import {
  draftFrom, fileLine, findRecipes, pagesLabel, pdfSource, readPdfRecipe, saveImported, uploadPdf, type FoundRecipe,
} from "../../lib/pdfImport";

type Read =
  | { kind: "waiting" }
  | { kind: "reading"; since: number }
  | { kind: "done"; x: Extraction }
  | { kind: "failed"; message: string; details: string };

interface Row {
  r: FoundRecipe;
  pick: boolean;
  photo?: { blob: Blob; url: string };
  usePhoto: boolean;
  read: Read;
  saved?: { id: string; how: "saved" | "checked"; warning?: string };
  skipped?: boolean;
}

type Stage =
  | { kind: "uploading"; percent: number; attempt: number }
  | { kind: "finding"; since: number }
  | { kind: "failed"; message: string; details: string; retry: "upload" | "find" }
  | { kind: "list" }
  /** The ones that look right, for a quick look before they're all saved */
  | { kind: "confirm" }
  | { kind: "saving"; done: number; of: number }
  | { kind: "reviewing"; queue: number[]; at: number }
  | { kind: "done" };

interface Props {
  file: File;
  family: boolean;
  onFamilyChange: (v: boolean) => void;
  chapters: Chapter[];
  profile: { id: string; household_id: string };
  onClose: () => void;
}

const errOf = (e: unknown) => (e instanceof PhotoError ? e : new PhotoError(String((e as Error)?.message ?? e), String((e as Error)?.stack ?? "")));

/** Reads a PDF of one recipe or many, then saves them — straight away, or after a check. */
export function PdfImport({ file, family, onFamilyChange, chapters, profile, onClose }: Props) {
  const navigate = useNavigate();
  const [stage, setStage] = useState<Stage>({ kind: "uploading", percent: 0, attempt: 1 });
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [savingOne, setSavingOne] = useState(false);
  const [pdfUrl, setPdfUrl] = useState("");
  const started = useRef(false);
  const path = useRef<string | null>(null);
  const log = useRef<string[]>([fileLine(file)]);
  const familyRef = useRef(family);
  familyRef.current = family;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const topRef = useRef<HTMLDivElement>(null);
  useTick(stage.kind === "finding" || rows.some((r) => r.read.kind === "reading"));

  // A local link to the PDF (for "Open the PDF"), and freeing the local links when leaving.
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => () => rowsRef.current.forEach((r) => r.photo && URL.revokeObjectURL(r.photo.url)), []);

  const patch = (i: number, p: Partial<Row>) => setRows((cur) => cur.map((row, j) => (j === i ? { ...row, ...p } : row)));
  const scrollTop = () => requestAnimationFrame(() => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));

  // ── 1. Upload, 2. find ──
  async function start(from: "upload" | "find") {
    setError(null);
    try {
      if (from === "upload" || !path.current) {
        const t0 = performance.now();
        setStage({ kind: "uploading", percent: 0, attempt: 1 });
        path.current = await uploadPdf(file, profile.household_id, (percent, attempt) => setStage({ kind: "uploading", percent, attempt }));
        log.current.push(`uploaded in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${path.current}`);
      }
      setStage({ kind: "finding", since: performance.now() });
      const found = await findRecipes(path.current, log.current);
      const fresh: Row[] = found.map((r) => ({ r, pick: true, usePhoto: true, read: { kind: "waiting" } }));
      setRows(fresh);
      setStage({ kind: "list" });
      findPhotos(found);
      // One recipe: read it straight away and go to the review.
      if (found.length === 1) void readAll([0], fresh, true);
    } catch (e) {
      const err = errOf(e);
      setStage({ kind: "failed", message: err.message, details: err.details, retry: path.current ? "find" : "upload" });
    }
  }

  useEffect(() => {
    // Once only (React's development mode runs this twice).
    if (started.current) return;
    started.current = true;
    scrollTop();
    void start("upload");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Cuts each recipe's dish photo out of the PDF, in the background. */
  async function findPhotos(found: FoundRecipe[]) {
    if (!found.some((r) => r.dish_photo)) return;
    const reader = await PdfReader.open(new Uint8Array(await file.arrayBuffer()));
    for (const [i, r] of found.entries()) {
      if (!r.dish_photo) continue;
      try {
        const blob = await reader.dishPhoto(r.dish_photo.page, r.dish_photo);
        if (blob) patch(i, { photo: { blob, url: URL.createObjectURL(blob) } });
      } catch (e) {
        console.warn("Couldn't take the photo out of the PDF:", e);
      }
    }
  }

  // ── 3. Read each recipe: the first alone (so the PDF gets cached), then two at a time ──
  async function readOne(i: number, list: Row[]): Promise<Extraction | null> {
    patch(i, { read: { kind: "reading", since: performance.now() } });
    try {
      const x = await readPdfRecipe(path.current!, list[i].r, familyRef.current, log.current);
      patch(i, { read: { kind: "done", x } });
      return x;
    } catch (e) {
      const err = errOf(e);
      patch(i, { read: { kind: "failed", message: err.message, details: err.details } });
      return null;
    }
  }

  async function readAll(indices: number[], list: Row[], single = false) {
    setError(null);
    indices.forEach((i) => patch(i, { read: { kind: "waiting" } }));
    const queue = [...indices];
    const first = queue.shift();
    if (first == null) return;
    const x = await readOne(first, list);
    const worker = async () => {
      for (let i = queue.shift(); i != null; i = queue.shift()) await readOne(i, list);
    };
    await Promise.all([worker(), worker()]);
    if (single && x) {
      setStage({ kind: "reviewing", queue: [first], at: 0 });
      scrollTop();
    }
  }

  // ── 4. Save ──
  const looksRight = (x: Extraction) =>
    !x.uncertain?.length && !!x.title?.trim() && (x.ingredients?.length ?? 0) > 0 && chapters.some((c) => c.name === x.suggested_chapter);
  const doneRow = (row: Row) => (row.pick && !row.saved && !row.skipped && row.read.kind === "done" ? row.read.x : null);

  const easyRows = () => rows.map((row, i) => [row, i] as const).filter(([row]) => {
    const x = doneRow(row);
    return x && looksRight(x);
  });

  /** Saves the ones ticked in the quick check; the rest go to the full review. */
  async function saveTicked(ticked: Set<number>) {
    setError(null);
    const easy = easyRows().filter(([, i]) => ticked.has(i));
    setStage({ kind: "saving", done: 0, of: easy.length });
    for (const [n, [row, i]] of easy.entries()) {
      const x = (row.read as { x: Extraction }).x;
      const chapter = chapters.find((c) => c.name === x.suggested_chapter)!;
      try {
        const saved = await saveImported(profile, draftFrom(x, chapter.id), [pdfSource(path.current!, row.r, x)], row.usePhoto ? row.photo?.blob : null);
        patch(i, { saved: { ...saved, how: "saved" } });
        rowsRef.current = rowsRef.current.map((rr, j) => (j === i ? { ...rr, saved: { ...saved, how: "saved" } } : rr));
      } catch (e) {
        setError(errOf(e).message);
      }
      setStage({ kind: "saving", done: n + 1, of: easy.length });
    }
    startChecks();
  }

  function startChecks() {
    const queue = rowsRef.current.map((row, i) => [row, i] as const).filter(([row]) => doneRow(row)).map(([, i]) => i);
    setStage(queue.length ? { kind: "reviewing", queue, at: 0 } : { kind: "done" });
    scrollTop();
  }

  function next(s: Extract<Stage, { kind: "reviewing" }>) {
    if (s.at + 1 < s.queue.length) setStage({ ...s, at: s.at + 1 });
    else setStage({ kind: "done" });
    scrollTop();
  }

  async function saveChecked(s: Extract<Stage, { kind: "reviewing" }>, d: Draft) {
    const i = s.queue[s.at];
    const row = rows[i];
    const x = (row.read as { x: Extraction }).x;
    setSavingOne(true);
    setError(null);
    try {
      const saved = await saveImported(profile, d, [pdfSource(path.current!, row.r, x)], row.usePhoto ? row.photo?.blob : null);
      patch(i, { saved: { ...saved, how: "checked" } });
      setSavingOne(false);
      // A PDF with just one recipe goes straight to it, like a photo import.
      if (rows.length === 1 && !saved.warning) return navigate(`/book/${saved.id}`);
      next(s);
    } catch (e) {
      setSavingOne(false);
      setError(errOf(e).message);
    }
  }

  // ───────────── Screens ─────────────
  const header = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="min-w-0 flex-1 truncate font-semibold"><span aria-hidden>📄 </span>{file.name}</p>
      {stage.kind !== "saving" && stage.kind !== "done" && (
        <button type="button" className="btn-ghost" onClick={onClose} disabled={savingOne}>Cancel</button>
      )}
    </div>
  );

  let body: ReactNode;
  if (stage.kind === "uploading" || stage.kind === "finding") {
    body = <Progress stage={stage} />;
  } else if (stage.kind === "failed") {
    body = <Failure message={stage.message} details={stage.details} onRetry={() => start(stage.retry)} onDismiss={onClose} />;
  } else if (stage.kind === "reviewing") {
    const i = stage.queue[stage.at];
    const row = rows[i];
    const x = (row.read as { x: Extraction }).x;
    const last = stage.at + 1 === stage.queue.length;
    body = (
      <ReviewForm
        key={i}
        extraction={x}
        pdf={{ url: pdfUrl, name: file.name, first_page: row.r.first_page, pages: pagesLabel(row.r), family, dishPhoto: row.usePhoto ? row.photo?.url : undefined }}
        heading={stage.queue.length > 1 || rows.length > 1 ? `Check ${stage.at + 1} of ${stage.queue.length}: ${row.r.title}` : undefined}
        saveLabel={rows.length === 1 ? "Save to book" : last ? "Save & finish" : "Save & next"}
        cancelLabel={rows.length === 1 ? "Discard" : "Skip"}
        chapters={chapters}
        saving={savingOne}
        onSave={(d) => saveChecked(stage, d)}
        onCancel={() => {
          if (rows.length === 1) return onClose();
          patch(i, { skipped: true });
          next(stage);
        }}
      />
    );
  } else if (stage.kind === "confirm") {
    body = (
      <QuickCheck
        items={easyRows().map(([row, i]) => ({ i, row, x: (row.read as { x: Extraction }).x }))}
        others={rows.filter((row) => { const x = doneRow(row); return x && !looksRight(x); }).length}
        onSave={saveTicked}
        onBack={() => { setStage({ kind: "list" }); scrollTop(); }}
      />
    );
  } else if (stage.kind === "done") {
    body = <Summary rows={rows} onAnother={onClose} />;
  } else {
    body = (
      <FoundList
        rows={rows}
        stage={stage}
        family={family}
        onFamilyChange={onFamilyChange}
        looksRight={looksRight}
        onPatch={patch}
        onRead={() => readAll(rows.map((r, i) => (r.pick && r.read.kind !== "done" ? i : -1)).filter((i) => i >= 0), rows)}
        onRetry={(i) => readAll([i], rows, rows.length === 1)}
        onSaveAll={() => { setStage({ kind: "confirm" }); scrollTop(); }}
        onCheck={startChecks}
      />
    );
  }

  return (
    <section ref={topRef} aria-label="Import from PDF" className="mt-6 scroll-mt-20 space-y-4 rounded-xl border border-rule bg-paper-deep/40 p-4">
      {header}
      {error && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
      {body}
    </section>
  );
}

/** Re-renders every second while something is running, for the seconds counters. */
function useTick(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [on]);
}

const since = (t: number) => `${Math.floor((performance.now() - t) / 1000)} s`;

function Progress({ stage }: { stage: Extract<Stage, { kind: "uploading" | "finding" }> }) {
  const steps = [
    ["uploading", "Uploading the PDF"],
    ["finding", "Finding the recipes"],
    ["reading", "Reading each recipe"],
  ] as const;
  const at = steps.findIndex(([k]) => k === stage.kind);
  return (
    <div role="status" aria-live="polite" className="rounded-2xl bg-ink p-4 text-paper">
      <ol className="space-y-1.5">
        {steps.map(([key, label], i) => {
          const state = at > i ? "done" : at === i ? "now" : "later";
          return (
            <li key={key} className={`flex items-center gap-2 ${state === "later" ? "text-paper/45" : ""}`}>
              <span aria-hidden className="grid size-5 shrink-0 place-items-center">
                {state === "done" ? "✓" : state === "now" ? <span className="size-4 animate-spin rounded-full border-2 border-paper border-t-transparent" /> : "·"}
              </span>
              <span className="font-semibold">{label}{state === "now" ? "…" : ""}</span>
              {state === "now" && stage.kind === "uploading" && (
                <span className="ml-auto tabular-nums">{stage.attempt === 2 && <span className="mr-2 text-paper/70">retrying</span>}{stage.percent}%</span>
              )}
              {state === "now" && stage.kind === "finding" && <span className="ml-auto tabular-nums text-paper/75">{since(stage.since)}</span>}
            </li>
          );
        })}
      </ol>
      {stage.kind === "uploading" && (
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-paper/20" aria-hidden>
          <div className="h-full rounded-full bg-paper transition-[width]" style={{ width: `${stage.percent}%` }} />
        </div>
      )}
      {stage.kind === "finding" && (
        <p className="mt-2 text-sm text-paper/80">Claude is looking through every page — usually 15–60 seconds, longer for big or scanned PDFs.</p>
      )}
    </div>
  );
}

function Failure({ message, details, onRetry, onDismiss, compact }: { message: string; details: string; onRetry: () => void; onDismiss?: () => void; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="alert" className={`rounded-2xl bg-ink text-paper ${compact ? "mt-2 p-3" : "p-4"}`}>
      <p className="font-semibold">{message}</p>
      {details && !compact && (
        <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-paper/10 p-2 text-xs whitespace-pre-wrap text-paper/80">{details}</pre>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="tap flex-1 rounded-xl bg-paper px-4 font-semibold text-ink" onClick={onRetry}>Try again</button>
        <button type="button" className="tap rounded-xl border border-paper/40 px-4 font-semibold"
          onClick={async () => { await copyText(`${message}\n\n${details}`); setCopied(true); }}>
          {copied ? "Copied ✓" : "Copy details"}
        </button>
        {onDismiss && <button type="button" className="tap rounded-xl border border-paper/40 px-4 font-semibold" onClick={onDismiss}>OK</button>}
      </div>
    </div>
  );
}

function FoundList({ rows, stage, family, onFamilyChange, looksRight, onPatch, onRead, onRetry, onSaveAll, onCheck }: {
  rows: Row[];
  stage: Extract<Stage, { kind: "list" | "saving" }>;
  family: boolean;
  onFamilyChange: (v: boolean) => void;
  looksRight: (x: Extraction) => boolean;
  onPatch: (i: number, p: Partial<Row>) => void;
  onRead: () => void;
  onRetry: (i: number) => void;
  onSaveAll: () => void;
  onCheck: () => void;
}) {
  const picked = rows.filter((r) => r.pick);
  const reading = rows.some((r) => r.read.kind === "reading");
  const started = rows.some((r) => r.read.kind !== "waiting");
  const allRead = picked.length > 0 && picked.every((r) => r.read.kind === "done" || r.read.kind === "failed");
  const ready = picked.filter((r) => r.read.kind === "done");
  const easy = ready.filter((r) => looksRight((r.read as { x: Extraction }).x)).length;
  const toCheck = ready.length - easy;
  const saving = stage.kind === "saving";
  const locked = started || saving;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-2xl font-semibold">Found {rows.length} {rows.length === 1 ? "recipe" : "recipes"}</h3>
        {!locked && rows.length > 1 && (
          <button type="button" className="tap text-sm font-semibold text-accent underline underline-offset-4"
            onClick={() => rows.forEach((_, i) => onPatch(i, { pick: picked.length !== rows.length }))}>
            {picked.length === rows.length ? "Untick all" : "Tick all"}
          </button>
        )}
      </div>

      <FamilyTick checked={family} onChange={onFamilyChange} disabled={locked} />

      <ul className="space-y-2" aria-label="Recipes in the PDF">
        {rows.map((row, i) => {
          const x = row.read.kind === "done" ? row.read.x : null;
          return (
            <li key={i} className={`rounded-xl border bg-paper p-2 ${row.pick ? "border-rule" : "border-rule/60 opacity-60"}`}>
              <div className="flex items-start gap-3">
                <label className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-lg p-1">
                  <input type="checkbox" className="mt-1 size-6 shrink-0 accent-accent" checked={row.pick} disabled={locked}
                    onChange={(e) => onPatch(i, { pick: e.target.checked })} />
                  <span className="min-w-0">
                    <span className="block font-display text-lg leading-snug font-semibold">{row.r.title}</span>
                    <span className="block text-sm text-ink-soft">
                      {pagesLabel(row.r)}
                      {row.r.credit && <> · from {row.r.credit}</>}
                    </span>
                  </span>
                </label>
                {row.photo && (
                  <label className="flex shrink-0 cursor-pointer flex-col items-center gap-1 text-center text-xs font-semibold">
                    <img src={row.photo.url} alt={`Photo of ${row.r.title} from the PDF`} className="size-20 rounded-lg border border-rule object-cover" />
                    <span className="flex items-center gap-1.5">
                      <input type="checkbox" className="size-5 accent-accent" checked={row.usePhoto} disabled={saving}
                        onChange={(e) => onPatch(i, { usePhoto: e.target.checked })} />
                      Our result
                    </span>
                  </label>
                )}
              </div>
              {row.pick && <ReadStatus read={row.read} looksRight={x ? looksRight(x) : false} onRetry={() => onRetry(i)} />}
            </li>
          );
        })}
      </ul>
      {rows.some((r) => r.photo) && (
        <p className="text-sm text-ink-soft">Ticked photos become each recipe's “Our result” photo.</p>
      )}

      {!started && (
        <button type="button" className="btn-primary w-full text-lg sm:w-auto" disabled={!picked.length} onClick={onRead}>
          Read {picked.length === 1 ? "this recipe" : `${picked.length} recipes`}
        </button>
      )}
      {started && !allRead && !reading && (
        <button type="button" className="btn-primary w-full text-lg sm:w-auto" onClick={onRead}>Read the rest</button>
      )}
      {saving && (
        <p role="status" className="rounded-2xl bg-ink p-4 font-semibold text-paper">Saving {stage.done + 1 > stage.of ? stage.of : stage.done + 1} of {stage.of}…</p>
      )}
      {allRead && !saving && ready.length > 0 && (
        <div className="space-y-2">
          <p className="text-ink-soft">
            {easy} {easy === 1 ? "looks" : "look"} right{toCheck > 0 && <> · {toCheck} {toCheck === 1 ? "needs" : "need"} a check (yellow fields or no clear chapter)</>}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            {easy > 0 ? (
              <button type="button" className="btn-primary text-lg" onClick={onSaveAll}>
                Save all that look right ({easy})…
              </button>
            ) : (
              <button type="button" className="btn-primary text-lg" onClick={onCheck}>Check {toCheck === 1 ? "the recipe" : `the ${toCheck} recipes`}</button>
            )}
            {easy > 0 && <button type="button" className="btn-ghost" onClick={onCheck}>Check every one myself</button>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Before "Save all that look right" saves anything: what was read, to glance over, with a tick for each. */
function QuickCheck({ items, others, onSave, onBack }: {
  items: { i: number; row: Row; x: Extraction }[];
  others: number;
  onSave: (ticked: Set<number>) => void;
  onBack: () => void;
}) {
  const [ticked, setTicked] = useState(() => new Set(items.map((it) => it.i)));
  const toggle = (i: number) => setTicked((cur) => {
    const next = new Set(cur);
    if (!next.delete(i)) next.add(i);
    return next;
  });
  const toReview = items.length - ticked.size + others;
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-2xl font-semibold">Quick check before saving</h3>
        <p className="mt-1 text-ink-soft">Nothing is saved yet. Tap “See the recipe” to look one over, and untick any that aren't right: you'll check those one by one after.</p>
      </div>
      <ul className="space-y-2" aria-label="Recipes to save">
        {items.map(({ i, row, x }) => (
          <li key={i} className={`rounded-xl border bg-paper p-3 ${ticked.has(i) ? "border-rule" : "border-rule/60 opacity-70"}`}>
            <label className="flex min-h-12 cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1 size-7 shrink-0 accent-accent" checked={ticked.has(i)} onChange={() => toggle(i)} />
              <span className="min-w-0">
                <span className="block font-display text-lg leading-snug font-semibold break-words">{x.title}</span>
                <span className="block text-sm text-ink-soft">
                  {[x.suggested_chapter, `${x.ingredients.length} ingredients`, `${x.steps.length} ${x.steps.length === 1 ? "step" : "steps"}`, pagesLabel(row.r)].filter(Boolean).join(" · ")}
                </span>
              </span>
            </label>
            <details className="mt-1">
              <summary className="tap flex cursor-pointer items-center font-semibold text-accent underline underline-offset-4">See the recipe</summary>
              <div className="grid gap-4 border-t border-rule pt-3 sm:grid-cols-2">
                <ul className="list-disc space-y-1 pl-5">
                  {x.ingredients.map((g, n) => <li key={n}>{[g.qty, g.unit, g.item].filter(Boolean).join(" ")}{g.prep && `, ${g.prep}`}</li>)}
                </ul>
                <ol className="list-decimal space-y-1.5 pl-6">
                  {x.steps.map((s, n) => <li key={n}>{s.text}</li>)}
                </ol>
              </div>
              {x.notes && <p className="mt-3 whitespace-pre-line text-ink-soft"><span className="font-semibold">Notes:</span> {x.notes}</p>}
            </details>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" className="btn-primary min-h-14 text-lg" onClick={() => onSave(ticked)}>
          {ticked.size
            ? `Save ${ticked.size === 1 ? "this recipe" : `these ${ticked.size} recipes`}${toReview ? `, then check ${toReview} more` : ""}`
            : `Check ${toReview === 1 ? "it" : `all ${toReview}`} one by one`}
        </button>
        <button type="button" className="btn-ghost min-h-14 px-6 text-lg" onClick={onBack}>Back</button>
      </div>
    </div>
  );
}

function ReadStatus({ read, looksRight, onRetry }: { read: Read; looksRight: boolean; onRetry: () => void }) {
  if (read.kind === "waiting") return null;
  if (read.kind === "reading") {
    return (
      <p className="mt-1 flex items-center gap-2 px-1 text-sm text-ink-soft" role="status">
        <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-accent border-t-transparent" /> Reading… {since(read.since)}
      </p>
    );
  }
  if (read.kind === "failed") return <Failure compact message={read.message} details={read.details} onRetry={onRetry} />;
  const n = read.x.uncertain?.length ?? 0;
  return (
    <p className={`mt-1 inline-block rounded-md px-2 py-0.5 text-sm font-semibold ${looksRight ? "bg-[#DDEFD9] text-[#1F5A2A]" : "bg-[#FFF4B8] text-[#7A5600]"}`}>
      {looksRight ? "✓ Looks right" : n ? `⚠ ${n} to check` : "⚠ Pick a chapter"}
      {read.x.suggested_chapter && <span className="font-normal"> · {read.x.suggested_chapter}</span>}
    </p>
  );
}

export function FamilyTick({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-lg ${disabled ? "opacity-60" : ""}`}>
      <input type="checkbox" className="mt-0.5 size-6 shrink-0 accent-accent" checked={checked} disabled={disabled}
        onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-semibold">This is our family's own recipe/book</span>
        <span className="block text-sm text-ink-soft">
          {checked ? "The method keeps the original's own words." : "Not ticked: the method is rewritten in our own words, like link imports."}
        </span>
      </span>
    </label>
  );
}

function Summary({ rows, onAnother }: { rows: Row[]; onAnother: () => void }) {
  const saved = rows.filter((r) => r.saved);
  const auto = saved.filter((r) => r.saved!.how === "saved").length;
  const checked = saved.length - auto;
  const skipped = rows.filter((r) => r.pick && r.skipped).length;
  const failed = rows.filter((r) => r.pick && !r.saved && r.read.kind === "failed").length;
  const parts = [`${auto} saved`, `${checked} reviewed`];
  return (
    <div className="space-y-3" role="status">
      <h3 className="text-2xl font-semibold">
        Imported {saved.length} {saved.length === 1 ? "recipe" : "recipes"}: {parts.join(", ")}
      </h3>
      {(skipped > 0 || failed > 0) && (
        <p className="text-ink-soft">
          {[skipped && `${skipped} skipped`, failed && `${failed} couldn't be read`].filter(Boolean).join(" · ")}
        </p>
      )}
      <ul className="divide-y divide-rule rounded-xl border border-rule bg-paper">
        {saved.map((r) => (
          <li key={r.saved!.id}>
            <Link to={`/book/${r.saved!.id}`} className="tap flex items-center gap-3 px-3 py-2 hover:bg-paper-deep">
              {r.usePhoto && r.photo && <img src={r.photo.url} alt="" className="size-10 rounded-md object-cover" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{r.r.title}</span>
                {r.saved!.warning && <span className="block text-sm text-[#B42318]">{r.saved!.warning}</span>}
              </span>
              <span className="shrink-0 text-sm text-ink-soft">{r.saved!.how === "saved" ? "saved" : "reviewed"} →</span>
            </Link>
          </li>
        ))}
      </ul>
      <button type="button" className="btn-ghost" onClick={onAnother}>Import another</button>
    </div>
  );
}
