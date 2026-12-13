import { supabase } from "./supabase";

/*
 * "Our result" photos. Each recipe has at most one, stored privately in the recipe-photos bucket at
 * <household>/<recipe>/<time>.jpg. A new upload always gets a new file name, so a photo's address
 * never changes and browsers can keep it cached; replacing or removing one deletes the old file.
 *
 * Adding a photo has four steps, each timed so slow ones can be spotted on a real phone:
 *   reading   – size, rotation and date from the first few hundred KB of the file (no decoding)
 *   shrinking – decoded straight to about 1600 px where the browser can (createImageBitmap with a
 *               resize, which never holds the full 48-megapixel picture in a canvas), else halved
 *               step by step; then encoded as JPEG
 *   uploading – with a percentage, a 60-second limit and one automatic retry
 *   saving    – the recipe row points at the new file; the old file is deleted
 */

const BUCKET = "recipe-photos";
/** Longest side after shrinking, in pixels. */
const MAX_SIDE = 1600;
const JPEG_QUALITY = 0.85;
const UPLOAD_TIMEOUT_MS = 60_000;

/** Signed links last a week; we reuse one until it has less than a day left (so the browser cache hits). */
const LINK_SECONDS = 7 * 24 * 60 * 60;
const REUSE_MARGIN_MS = 24 * 60 * 60 * 1000;
const LINKS_KEY = "recipe-photo-links";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export type PhotoStage = "reading" | "shrinking" | "uploading" | "saving" | "done";
export interface PhotoProgress {
  stage: PhotoStage;
  /** Upload percentage, 0–100 */
  percent?: number;
  /** 2 while the automatic retry runs */
  attempt?: number;
}
export interface PhotoTimings {
  readMs: number;
  shrinkMs: number;
  uploadMs: number;
  saveMs: number;
  totalMs: number;
  method: string;
  attempts: number;
  original: string;
  result: string;
}

/** A failure the person can read; `details` is the technical part for "Copy details". */
export class PhotoError extends Error {
  details: string;
  constructor(message: string, details = "") {
    super(message);
    this.details = details;
  }
}

// ───────────── Reading: size, rotation and date without decoding ─────────────

interface PhotoInfo {
  /** Pixel size as stored in the file (before rotation), when the file says */
  width?: number;
  height?: number;
  /** EXIF orientation 1–8 (5–8 mean the picture is turned sideways) */
  orientation: number;
  taken: Date | null;
}

/** Reads a JPEG's header: its pixel size, camera rotation and the date it was taken. */
export async function readPhotoInfo(file: File): Promise<PhotoInfo> {
  const info: PhotoInfo = { orientation: 1, taken: null };
  try {
    // EXIF (with its thumbnail) is at most 64 KB and comes first; the size marker follows it.
    const v = new DataView(await file.slice(0, 512 * 1024).arrayBuffer());
    if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return info; // not a JPEG
    let p = 2;
    while (p + 9 < v.byteLength) {
      const marker = v.getUint16(p);
      if ((marker & 0xff00) !== 0xff00) break;
      const len = v.getUint16(p + 2);
      if (marker === 0xffe1 && v.getUint32(p + 4) === 0x45786966) readExif(v, p + 10, info); // "Exif"
      // Start-of-frame markers (C0–CF except C4, C8, CC) hold the height and width.
      if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker)) {
        info.height = v.getUint16(p + 5);
        info.width = v.getUint16(p + 7);
        break;
      }
      if (marker === 0xffda) break; // image data starts
      p += 2 + len;
    }
  } catch {
    /* unreadable header: decode without hints, date = added */
  }
  return info;
}

/** When the photo was taken, from the camera's EXIF data, or null if it doesn't say. */
export async function photoTakenAt(file: File): Promise<Date | null> {
  return (await readPhotoInfo(file)).taken;
}

function readExif(v: DataView, tiff: number, info: PhotoInfo) {
  const little = v.getUint16(tiff) === 0x4949;
  const u16 = (o: number) => v.getUint16(tiff + o, little);
  const u32 = (o: number) => v.getUint32(tiff + o, little);
  const find = (ifd: number, tag: number) => {
    const count = u16(ifd);
    for (let i = 0; i < count; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === tag) return e;
    }
    return null;
  };
  const dateAt = (e: number | null) => {
    if (e == null) return null;
    const off = u32(e + 8);
    let s = "";
    for (let i = 0; i < 19; i++) s += String.fromCharCode(v.getUint8(tiff + off + i));
    const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s); // camera's local time
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    return isNaN(d.getTime()) || d.getFullYear() < 1990 || d.getTime() > Date.now() + 86_400_000 ? null : d;
  };
  try {
    const ifd0 = u32(4);
    const o = find(ifd0, 0x0112);
    if (o != null) info.orientation = u16(o + 8) || 1;
    const exifPtr = find(ifd0, 0x8769);
    info.taken = (exifPtr != null ? dateAt(find(u32(exifPtr + 8), 0x9003)) : null) ?? dateAt(find(ifd0, 0x0132));
  } catch {
    /* damaged EXIF: keep what we have */
  }
}

// ───────────── Shrinking ─────────────

type Drawable = ImageBitmap | HTMLImageElement;
const sizeOf = (d: Drawable) =>
  d instanceof HTMLImageElement ? { w: d.naturalWidth, h: d.naturalHeight } : { w: d.width, h: d.height };

/** Decodes the photo, already reduced to about MAX_SIDE when the browser can do that while decoding. */
async function decode(file: File, info: PhotoInfo, maxSide: number): Promise<{ img: Drawable; method: string }> {
  if (typeof createImageBitmap === "function") {
    if (info.width && info.height) {
      // Size as it will be shown (turned upright), and the width that makes its long side MAX_SIDE.
      const sideways = info.orientation >= 5;
      const w = sideways ? info.height : info.width;
      const h = sideways ? info.width : info.height;
      const scale = Math.min(1, maxSide / Math.max(w, h));
      try {
        // Only the width is given, so the height always keeps the picture's proportions.
        const img = await createImageBitmap(file, {
          imageOrientation: "from-image",
          resizeWidth: Math.max(1, Math.round(w * scale)),
          resizeQuality: "high",
        });
        return { img, method: "decode-and-resize" };
      } catch {
        /* this browser can't resize while decoding: try a plain decode */
      }
    }
    try {
      return { img: await createImageBitmap(file, { imageOrientation: "from-image" }), method: "bitmap + steps" };
    } catch {
      /* not decodable this way (e.g. HEIC): try an <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { img, method: "img + steps" };
  } catch {
    throw new PhotoError(
      "That photo couldn't be opened here. Try taking a new one, or pick a JPEG from your gallery.",
      `decode failed: type=${file.type || "unknown"} size=${file.size}`,
    );
  } finally {
    // The <img> keeps its decoded pixels after the URL is released.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/** Draws `src` at w×h; halves first when it is much bigger, which is faster and looks better. */
function drawFit(src: Drawable, w: number, h: number): HTMLCanvasElement {
  let cur: CanvasImageSource = src;
  let { w: cw, h: ch } = sizeOf(src);
  const temps: HTMLCanvasElement[] = [];
  while (cw / 2 >= w && ch / 2 >= h) {
    cw = Math.round(cw / 2);
    ch = Math.round(ch / 2);
    const t = document.createElement("canvas");
    t.width = cw;
    t.height = ch;
    const tctx = t.getContext("2d")!;
    tctx.imageSmoothingQuality = "high";
    tctx.drawImage(cur, 0, 0, cw, ch);
    temps.push(t);
    cur = t;
  }
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d");
  if (!ctx) throw new PhotoError("This browser can't resize photos.", "no 2d canvas context");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(cur, 0, 0, w, h);
  temps.forEach((t) => (t.width = t.height = 0)); // free their memory now
  return out;
}

/**
 * Shrinks a photo to about 1600 px on its long side (or `maxSide`) as a good-quality JPEG, kept upright.
 * Recipe cards use 2000 px and a little more quality, so small and handwritten text stays readable.
 */
export async function shrinkPhoto(
  file: File,
  info?: PhotoInfo,
  { maxSide = MAX_SIDE, quality = JPEG_QUALITY }: { maxSide?: number; quality?: number } = {},
): Promise<{ blob: Blob; method: string; size: string }> {
  const { img, method } = await decode(file, info ?? (await readPhotoInfo(file)), maxSide);
  try {
    const { w: sw, h: sh } = sizeOf(img);
    const scale = Math.min(1, maxSide / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const canvas = drawFit(img, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    canvas.width = canvas.height = 0;
    if (!blob) throw new PhotoError("The photo couldn't be prepared for upload.", "canvas.toBlob returned null");
    return { blob, method, size: `${w}×${h}` };
  } finally {
    if ("close" in img) img.close();
  }
}

// ───────────── Uploading ─────────────

/** One upload attempt with progress and a time limit. Resolves on success; rejects with details. */
function uploadOnce(
  bucket: string,
  path: string,
  blob: Blob,
  token: string,
  upsert: boolean,
  onPercent: (p: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const encoded = path.split("/").map(encodeURIComponent).join("/");
    xhr.open("POST", `${SUPABASE_URL}/storage/v1/object/${bucket}/${encoded}`);
    xhr.setRequestHeader("authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", ANON_KEY);
    xhr.setRequestHeader("content-type", blob.type || "image/jpeg");
    // Each upload has its own name, so it can be cached for good.
    xhr.setRequestHeader("cache-control", "max-age=31536000");
    xhr.setRequestHeader("x-upsert", upsert ? "true" : "false");
    xhr.timeout = uploadTimeout(blob);
    xhr.upload.onprogress = (e) => e.lengthComputable && onPercent(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject({ kind: "http", status: xhr.status, body: xhr.responseText.slice(0, 500) });
    xhr.ontimeout = () => reject({ kind: "timeout" });
    xhr.onerror = () => reject({ kind: "network" });
    xhr.send(blob);
  });
}

/** 60 s, or longer for big files (e.g. a 20 MB PDF on a slow connection: about 30 KB a second). */
const uploadTimeout = (blob: Blob) => Math.max(UPLOAD_TIMEOUT_MS, Math.round(blob.size / 30));

type UploadFailure = { kind: "http"; status: number; body: string } | { kind: "timeout" } | { kind: "network" };
const describe = (f: UploadFailure) =>
  f.kind === "timeout"
    ? "no answer in time"
    : f.kind === "network"
      ? "the connection dropped or couldn't be made"
      : `the server said ${f.status}: ${f.body}`;
/** Worth trying again: time-outs, dropped connections and server-side hiccups (not "not allowed"). */
const transient = (f: UploadFailure) => f.kind !== "http" || f.status >= 500 || f.status === 408 || f.status === 429;

/**
 * Uploads with a 60-second limit per try and one automatic retry. Returns how many tries it took and
 * where the file ended up. `newNameOnRetry` (for buckets where files can only be added, never replaced)
 * makes the retry save under "<name>-2.jpg" instead of overwriting a half-finished first try.
 */
export async function uploadWithRetry(
  path: string,
  blob: Blob,
  onProgress: (p: PhotoProgress) => void,
  { bucket = BUCKET, newNameOnRetry = false }: { bucket?: string; newNameOnRetry?: boolean } = {},
): Promise<{ attempts: number; path: string }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new PhotoError("You're signed out. Sign in again, then add the photo.", "no session token");
  let first: UploadFailure | null = null;
  for (const attempt of [1, 2]) {
    onProgress({ stage: "uploading", percent: 0, attempt });
    const target = attempt === 2 && newNameOnRetry ? path.replace(/(\.\w+)$/, "-2$1") : path;
    try {
      // The retry may overwrite a half-finished first try (unless it gets a new name), so it may replace the file.
      const upsert = attempt === 2 && !newNameOnRetry;
      await uploadOnce(bucket, target, blob, token, upsert, (percent) => onProgress({ stage: "uploading", percent, attempt }));
      return { attempts: attempt, path: target };
    } catch (e) {
      const f = e as UploadFailure;
      if (attempt === 1 && transient(f)) {
        first = f;
        continue;
      }
      throw new PhotoError(
        f.kind === "timeout" || f.kind === "network"
          ? "The photo didn't upload — the connection is too slow or dropped. Try again on a stronger signal."
          : `The photo didn't upload: ${f.kind === "http" ? `${f.status} ${f.body}` : ""}`.trim(),
        [first && `try 1: ${describe(first)}`, `try ${attempt}: ${describe(f)}`].filter(Boolean).join("\n"),
      );
    }
  }
  throw new PhotoError("The photo didn't upload.", "unreachable");
}

// ───────────── Add / replace / remove ─────────────

const now = () => performance.now();
export const kb = (n: number) => `${Math.round(n / 1024)} KB`;

/**
 * Reads, shrinks and uploads a photo, makes it the recipe's photo, then deletes the old file (if any).
 * Reports each step to `onProgress` and returns how long each one took.
 */
export async function setRecipePhoto(
  recipe: { id: string; household_id: string; hero_image_path?: string | null },
  file: File,
  onProgress: (p: PhotoProgress) => void = () => {},
): Promise<{ path: string; at: string; url: string; timings: PhotoTimings }> {
  const t0 = now();
  const t: Partial<PhotoTimings> = {};
  let stage: PhotoStage = "reading";
  try {
    onProgress({ stage });
    const info = await readPhotoInfo(file);
    t.readMs = now() - t0;
    t.original = `${info.width && info.height ? `${info.width}×${info.height}, ` : ""}${kb(file.size)}`;

    stage = "shrinking";
    onProgress({ stage });
    const t1 = now();
    const { blob, method, size } = await shrinkPhoto(file, info);
    t.shrinkMs = now() - t1;
    t.method = method;
    t.result = `${size}, ${kb(blob.size)}`;

    stage = "uploading";
    const t2 = now();
    const path = `${recipe.household_id}/${recipe.id}/${Date.now()}.jpg`;
    t.attempts = (await uploadWithRetry(path, blob, onProgress)).attempts;
    t.uploadMs = now() - t2;

    stage = "saving";
    onProgress({ stage });
    const t3 = now();
    // A photo with no date of its own (e.g. one taken just now) is dated today.
    const at = (info.taken ?? new Date()).toISOString();
    const { error } = await supabase
      .from("recipes")
      .update({ hero_image_path: path, hero_image_at: at })
      .eq("id", recipe.id)
      .select("id")
      .single();
    if (error) {
      await supabase.storage.from(BUCKET).remove([path]); // don't leave an unused file behind
      throw new PhotoError(`The photo uploaded but couldn't be saved on the recipe: ${error.message}`, `${error.code ?? ""} ${error.details ?? ""}`);
    }
    if (recipe.hero_image_path && recipe.hero_image_path !== path) await deleteFiles([recipe.hero_image_path]);
    t.saveMs = now() - t3;
    t.totalMs = now() - t0;
    onProgress({ stage: "done" });
    return { path, at, url: URL.createObjectURL(blob), timings: t as PhotoTimings };
  } catch (e) {
    const err = e instanceof PhotoError ? e : new PhotoError(`Something went wrong adding the photo: ${(e as Error).message}`, String((e as Error).stack ?? e));
    err.details = [
      `step: ${stage}`,
      err.details,
      t.original && `original: ${t.original}`,
      t.result && `shrunk: ${t.result} (${t.method})`,
      timingLine(t),
      `file: ${file.type || "unknown type"}`,
      `browser: ${navigator.userAgent}`,
      `time: ${new Date().toISOString()}`,
    ].filter(Boolean).join("\n");
    throw err;
  }
}

/** "reading 0.0 s · shrinking 1.2 s · uploading 3.4 s · saving 0.3 s" */
export function timingLine(t: Partial<PhotoTimings>): string {
  const s = (ms?: number) => (ms == null ? null : `${(ms / 1000).toFixed(1)} s`);
  return [
    t.readMs != null && `reading ${s(t.readMs)}`,
    t.shrinkMs != null && `shrinking ${s(t.shrinkMs)}`,
    t.uploadMs != null && `uploading ${s(t.uploadMs)}${t.attempts === 2 ? " (2 tries)" : ""}`,
    t.saveMs != null && `saving ${s(t.saveMs)}`,
  ].filter(Boolean).join(" · ");
}

/** Takes the photo off the recipe and deletes its file. */
export async function removeRecipePhoto(recipe: { id: string; hero_image_path?: string | null }): Promise<void> {
  const { error } = await supabase
    .from("recipes")
    .update({ hero_image_path: null, hero_image_at: null })
    .eq("id", recipe.id)
    .select("id")
    .single();
  if (error) throw new PhotoError(`Couldn't remove the photo: ${error.message}`);
  if (recipe.hero_image_path) await deleteFiles([recipe.hero_image_path]);
}

/** Deletes photo files; a failure here only leaves a stray file, so it never blocks the user. */
export async function deleteFiles(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const { error } = await supabase.storage.from(BUCKET).remove(paths);
  if (error) console.warn("Couldn't delete old photo file(s)", paths, error.message);
  forgetLinks(paths);
}

// ───────────── Showing ─────────────

type LinkCache = Record<string, { url: string; exp: number }>;
const readCache = (): LinkCache => {
  try {
    return JSON.parse(localStorage.getItem(LINKS_KEY) ?? "{}") as LinkCache;
  } catch {
    return {};
  }
};
const writeCache = (c: LinkCache) => {
  try {
    localStorage.setItem(LINKS_KEY, JSON.stringify(c));
  } catch {
    /* storage full or blocked: links just won't be reused */
  }
};
function forgetLinks(paths: string[]) {
  const c = readCache();
  paths.forEach((p) => delete c[p]);
  writeCache(c);
}

/** Links to show private photos, reusing saved ones so the photos come from the browser's cache. */
export async function photoLinks(paths: string[]): Promise<Record<string, string>> {
  const nowMs = Date.now();
  const cache = readCache();
  for (const [p, v] of Object.entries(cache)) if (v.exp < nowMs) delete cache[p];
  const need = [...new Set(paths)].filter((p) => !cache[p] || cache[p].exp - nowMs < REUSE_MARGIN_MS);
  if (need.length) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(need, LINK_SECONDS);
    if (error) console.warn("Couldn't get photo links", error.message);
    data?.forEach((d) => {
      if (d.path && d.signedUrl) cache[d.path] = { url: d.signedUrl, exp: nowMs + LINK_SECONDS * 1000 };
    });
    writeCache(cache);
  }
  return Object.fromEntries(paths.filter((p) => cache[p]).map((p) => [p, cache[p].url]));
}

const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
/** "12 Dec 2026" */
export const photoDate = (iso: string | null | undefined) => (iso ? day.format(new Date(iso)) : "");
