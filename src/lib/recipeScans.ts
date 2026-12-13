import { supabase } from "./supabase";
import { kb, PhotoError, readPhotoInfo, shrinkPhoto, uploadWithRetry } from "./photos";
import type { Extraction } from "./types";

/*
 * Adding a recipe from photos (printed recipes, cookbook pages, handwritten cards). Up to three photos
 * of one recipe go through the same fast shrinking as "Our result" photos, but kept sharper (2000 px)
 * so small and handwritten text stays readable. They're uploaded to the private recipe-sources bucket
 * at <household>/scans/<batch>/<n>.jpg — the original card is kept for good — and the extract-recipe
 * Edge Function reads them with Claude's vision.
 *
 * Uploading and reading are separate, so if reading fails, "Try again" reads the same uploaded photos
 * instead of uploading them again.
 */

export const SOURCES_BUCKET = "recipe-sources";
export const MAX_SCANS = 3;
const SCAN_SIDE = 2000;
const SCAN_QUALITY = 0.88;
/** Reading a handwritten card carefully can take a minute; give up after three. */
const READ_TIMEOUT_MS = 180_000;

export type ScanStage = "reading" | "shrinking" | "uploading" | "extracting";
export interface ScanProgress {
  stage: ScanStage;
  /** Which photo (1-based) and how many, for reading/shrinking/uploading */
  photo?: number;
  of?: number;
  percent?: number;
  attempt?: number;
}

/** A photo that's been shrunk and uploaded. `url` is a local link to the shrunk copy, for showing it. */
export interface Scan {
  path: string;
  url: string;
}

export const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
export const browserLines =() => [`browser: ${navigator.userAgent}`, `time: ${new Date().toISOString()}`];

/** Shrinks and uploads the photos, in order. Returns where each one is stored and a log for "Copy details". */
export async function uploadRecipePhotos(
  files: File[],
  householdId: string,
  onProgress: (p: ScanProgress) => void,
): Promise<{ scans: Scan[]; log: string[] }> {
  const batch = crypto.randomUUID();
  const scans: Scan[] = [];
  const log: string[] = [];
  let stage: ScanStage = "reading";
  let n = 0;
  try {
    for (const [i, file] of files.entries()) {
      n = i + 1;
      const of = files.length;
      const t0 = performance.now();
      stage = "reading";
      onProgress({ stage, photo: n, of });
      const info = await readPhotoInfo(file);
      const t1 = performance.now();

      stage = "shrinking";
      onProgress({ stage, photo: n, of });
      const { blob, method, size } = await shrinkPhoto(file, info, { maxSide: SCAN_SIDE, quality: SCAN_QUALITY });
      const t2 = performance.now();

      stage = "uploading";
      const { attempts, path } = await uploadWithRetry(
        `${householdId}/scans/${batch}/${n}.jpg`,
        blob,
        (p) => onProgress({ stage: "uploading", photo: n, of, percent: p.percent, attempt: p.attempt }),
        { bucket: SOURCES_BUCKET, newNameOnRetry: true },
      );
      const t3 = performance.now();
      scans.push({ path, url: URL.createObjectURL(blob) });
      log.push(
        `photo ${n}: ${info.width && info.height ? `${info.width}×${info.height}, ` : ""}${kb(file.size)} → ${size}, ${kb(blob.size)} (${method})` +
          ` · reading ${secs(t1 - t0)} · shrinking ${secs(t2 - t1)} · uploading ${secs(t3 - t2)}${attempts === 2 ? " (2 tries)" : ""}`,
      );
    }
    return { scans, log };
  } catch (e) {
    scans.forEach((s) => URL.revokeObjectURL(s.url));
    const err = e instanceof PhotoError ? e : new PhotoError(`Something went wrong with photo ${n}: ${(e as Error)?.message ?? e}`, String((e as Error)?.stack ?? ""));
    err.details = [`step: ${stage} (photo ${n} of ${files.length})`, err.details, ...log, `file: ${files[n - 1]?.type || "unknown type"}`, ...browserLines()]
      .filter(Boolean)
      .join("\n");
    throw err;
  }
}

/** Asks the Edge Function to read the uploaded photos. Throws a PhotoError with the real reason. */
export async function readRecipeFromPhotos(scans: Scan[], log: string[]): Promise<{ extraction: Extraction; ms: number }> {
  const { data, ms } = await callReader<Extraction>(
    { photos: scans.map((s) => s.path) },
    READ_TIMEOUT_MS,
    "reading the recipe",
    [...log, ...scans.map((s, i) => `stored ${i + 1}: ${s.path}`)],
  );
  return { extraction: data, ms };
}

/**
 * Calls the extract-recipe Edge Function. On failure throws a PhotoError with the function's own
 * message and the details for "Copy details" (step, HTTP status, how long it waited, `lines`).
 */
export async function callReader<T>(body: object, timeoutMs: number, step: string, lines: string[] = []): Promise<{ data: T; ms: number }> {
  const t0 = performance.now();
  const { data, error } = await supabase.functions.invoke<T>("extract-recipe", { body, timeout: timeoutMs });
  const ms = performance.now() - t0;
  if (!error && data) return { data, ms };

  // The function answers { error: "friendly message" } with a non-200 status.
  let message = error?.message ?? "No answer came back.";
  let status = "";
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    status = `HTTP ${ctx.status}`;
    try {
      message = (await ctx.json()).error ?? message;
    } catch {
      /* not JSON: keep the default */
    }
  } else if (/abort|timed? ?out/i.test(message)) {
    message = `That took longer than ${Math.round(timeoutMs / 60_000)} minutes, so it was stopped. Try again.`;
  } else if (/fetch|network|load failed/i.test(message)) {
    message = "Couldn't reach the recipe reader — check the connection and try again.";
  }
  throw new PhotoError(
    message,
    [
      `step: ${step}`,
      [status, error?.name, error?.message].filter(Boolean).join(" · "),
      `waited ${secs(ms)}`,
      ...lines,
      ...browserLines(),
    ].join("\n"),
  );
}

/** Short-lived links to show a recipe's original photos (private bucket). */
export async function sourcePhotoLinks(paths: string[]): Promise<string[]> {
  const { data, error } = await supabase.storage.from(SOURCES_BUCKET).createSignedUrls(paths, 60 * 60);
  if (error) throw new PhotoError(`Couldn't open the original: ${error.message}`);
  return paths.map((p) => data?.find((d) => d.path === p)?.signedUrl ?? "").filter(Boolean);
}
