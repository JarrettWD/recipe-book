import { supabase } from "./supabase";

/*
 * "Our result" photos. Each recipe has at most one, stored privately in the recipe-photos bucket at
 * <household>/<recipe>/<time>.jpg. A new upload always gets a new file name, so a photo's address
 * never changes and browsers can keep it cached; replacing or removing one deletes the old file.
 */

const BUCKET = "recipe-photos";
/** Longest side after shrinking, in pixels. */
const MAX_SIDE = 1600;
const JPEG_QUALITY = 0.85;

/** Signed links last a week; we reuse one until it has less than a day left (so the browser cache hits). */
const LINK_SECONDS = 7 * 24 * 60 * 60;
const REUSE_MARGIN_MS = 24 * 60 * 60 * 1000;
const LINKS_KEY = "recipe-photo-links";

export class PhotoError extends Error {}

/** Shrinks a picked photo to about 1600 px on its long side as a good-quality JPEG. Keeps it upright. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new PhotoError(
        "That photo couldn't be opened here. Try taking a new one, or pick a JPEG from your gallery.",
      );
    }
    // Browsers apply the camera's rotation (EXIF orientation) when drawing, so the result stays upright.
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new PhotoError("This browser can't resize photos.");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob) throw new PhotoError("The photo couldn't be prepared for upload.");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * When the photo was taken, from the camera's EXIF data (DateTimeOriginal), or null if it doesn't say.
 * Reads only the start of the file; works for JPEGs, which is what phone cameras hand to browsers.
 */
export async function photoTakenAt(file: File): Promise<Date | null> {
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null; // not a JPEG
    let p = 2;
    while (p + 4 <= v.byteLength) {
      const marker = v.getUint16(p);
      const len = v.getUint16(p + 2);
      if ((marker & 0xff00) !== 0xff00) return null;
      if (marker === 0xffe1 && v.getUint32(p + 4) === 0x45786966) return readExifDate(v, p + 10); // "Exif"
      if (marker === 0xffda) return null; // image data starts: no EXIF
      p += 2 + len;
    }
  } catch {
    /* unreadable: fall back to "added" date */
  }
  return null;
}

function readExifDate(v: DataView, tiff: number): Date | null {
  const little = v.getUint16(tiff) === 0x4949;
  const u16 = (o: number) => v.getUint16(tiff + o, little);
  const u32 = (o: number) => v.getUint32(tiff + o, little);
  /** Finds a tag in the IFD at offset `ifd`; returns the entry's offset or null. */
  const find = (ifd: number, tag: number) => {
    const count = u16(ifd);
    for (let i = 0; i < count; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === tag) return e;
    }
    return null;
  };
  const ifd0 = u32(4);
  const exifPtr = find(ifd0, 0x8769);
  const fromEntry = (e: number | null) => {
    if (e == null) return null;
    const off = u32(e + 8);
    let s = "";
    for (let i = 0; i < 19; i++) s += String.fromCharCode(v.getUint8(tiff + off + i));
    // "2026:12:11 18:45:02" (camera's local time)
    const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s);
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    return isNaN(d.getTime()) || d.getFullYear() < 1990 || d.getTime() > Date.now() + 86_400_000 ? null : d;
  };
  if (exifPtr != null) {
    const date = fromEntry(find(u32(exifPtr + 8), 0x9003)); // DateTimeOriginal
    if (date) return date;
  }
  return fromEntry(find(ifd0, 0x0132)); // DateTime
}

/**
 * Shrinks and uploads a photo, makes it the recipe's photo, then deletes the old file (if any).
 * Returns the new path, its date and a link to show it straight away.
 */
export async function setRecipePhoto(
  recipe: { id: string; household_id: string; hero_image_path?: string | null },
  file: File,
): Promise<{ path: string; at: string; url: string }> {
  const [blob, taken] = await Promise.all([shrinkPhoto(file), photoTakenAt(file)]);
  const path = `${recipe.household_id}/${recipe.id}/${Date.now()}.jpg`;
  const up = await supabase.storage.from(BUCKET).upload(path, blob, {
    contentType: "image/jpeg",
    cacheControl: "31536000", // each upload has its own name, so it can be cached for good
    upsert: false,
  });
  if (up.error) throw new PhotoError(`The photo didn't upload: ${up.error.message}`);

  const at = (taken ?? new Date()).toISOString();
  const { error } = await supabase
    .from("recipes")
    .update({ hero_image_path: path, hero_image_at: at })
    .eq("id", recipe.id)
    .select("id")
    .single();
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]); // don't leave an unused file behind
    throw new PhotoError(`The photo uploaded but couldn't be saved on the recipe: ${error.message}`);
  }
  if (recipe.hero_image_path && recipe.hero_image_path !== path) await deleteFiles([recipe.hero_image_path]);
  const url = URL.createObjectURL(blob); // shows instantly, no second download
  return { path, at, url };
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
  const now = Date.now();
  const cache = readCache();
  for (const [p, v] of Object.entries(cache)) if (v.exp < now) delete cache[p];
  const need = [...new Set(paths)].filter((p) => !cache[p] || cache[p].exp - now < REUSE_MARGIN_MS);
  if (need.length) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(need, LINK_SECONDS);
    if (error) console.warn("Couldn't get photo links", error.message);
    data?.forEach((d) => {
      if (d.path && d.signedUrl) cache[d.path] = { url: d.signedUrl, exp: now + LINK_SECONDS * 1000 };
    });
    writeCache(cache);
  }
  return Object.fromEntries(paths.filter((p) => cache[p]).map((p) => [p, cache[p].url]));
}

const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
/** "12 Dec 2026" */
export const photoDate = (iso: string | null | undefined) => (iso ? day.format(new Date(iso)) : "");
