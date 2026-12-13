/*
 * Finding the photos inside a PDF, in the browser, with no extra library.
 *
 * A PDF is a list of numbered "objects". Pages point (through their resources) at image objects,
 * and each page's drawing instructions say where each image goes. This reads just enough of that to
 * answer: which photos are on page N, how big are they, and where on the page are they? Then, given
 * the box Claude saw the dish photo in, it picks that photo (or crops it out of a scanned page) and
 * turns it into a JPEG for "Our result".
 *
 * Handles what PDFs from phones, scanners, Word, Pages, Canva and "Print to PDF" use for photos:
 * JPEG images (DCTDecode) and 8-bit RGB/grey images (FlateDecode, with PNG predictors), in plain or
 * compressed object streams. Anything else (encrypted files, unusual image types) just gives no photo.
 */

export interface PdfImage {
  ref: number;
  width: number;
  height: number;
  /** Where it's drawn, as fractions of the page from the top-left (if the page's instructions said) */
  place?: Box;
}
export interface PdfPage {
  width: number;
  height: number;
  images: PdfImage[];
}
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Obj {
  dict: string;
  /** Byte range of the stream's data, for objects that have one */
  data?: [number, number];
}

const MIN_PHOTO_SIDE = 200;

export class PdfReader {
  private text: string;
  private top = new Map<number, number>();
  private packed = new Map<number, string>();
  private cache = new Map<number, Obj | null>();
  pages: PdfPage[] = [];
  encrypted = false;

  private constructor(private bytes: Uint8Array) {
    // One character per byte, so positions in the text are positions in the file.
    this.text = new TextDecoder("latin1").decode(bytes);
  }

  /** Reads the PDF's pages and the photos on them. Never throws: a PDF it can't follow has no photos. */
  static async open(bytes: Uint8Array): Promise<PdfReader> {
    const r = new PdfReader(bytes);
    try {
      await r.load();
    } catch (e) {
      console.warn("Couldn't look for photos in the PDF:", e);
    }
    return r;
  }

  private async load() {
    for (const m of this.text.matchAll(/(\d+)\s+\d+\s+obj\b/g)) this.top.set(Number(m[1]), m.index! + m[0].length);
    this.encrypted = /\/Encrypt\s+(\d+\s+\d+\s+R|<<)/.test(this.text.slice(-4096)) || /trailer[\s\S]{0,400}\/Encrypt/.test(this.text);
    // Compressed object streams (most modern PDFs keep their page objects in these).
    for (const num of this.top.keys()) {
      const o = this.obj(num);
      if (!o?.data || !/\/Type\s*\/ObjStm\b/.test(o.dict)) continue;
      const raw = await this.streamBytes(o);
      if (!raw) continue;
      const s = new TextDecoder("latin1").decode(raw);
      const n = num_(val(o.dict, "N"));
      const first = num_(val(o.dict, "First"));
      const head = s.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i < n; i++) {
        const id = head[i * 2];
        const start = first + head[i * 2 + 1];
        const end = i + 1 < n ? first + head[i * 2 + 3] : s.length;
        if (!this.top.has(id) && !this.packed.has(id)) this.packed.set(id, s.slice(start, end));
      }
    }
    this.cache.clear();

    const leaves = this.pageDicts();
    for (const { dict, inherited } of leaves) {
      const box = (this.resolve(val(dict, "MediaBox") ?? inherited.mediaBox ?? "") || "[0 0 612 792]").match(/-?[\d.]+/g)!.map(Number);
      const width = Math.abs(box[2] - box[0]) || 612;
      const height = Math.abs(box[3] - box[1]) || 792;
      const resources = this.resolve(val(dict, "Resources") ?? inherited.resources ?? "");
      const images = new Map<number, PdfImage>();
      const names = new Map<string, number>();
      this.collectImages(resources, images, names, 0);
      // Where each image is drawn: follow the page's drawing instructions.
      if (images.size) {
        try {
          const content = await this.pageContent(dict);
          if (content) placeImages(content, names, images, box[0], box[1], width, height);
        } catch (e) {
          console.warn("Couldn't follow a page's drawing instructions:", e);
        }
      }
      this.pages.push({ width, height, images: [...images.values()] });
    }
  }

  get pageCount() {
    return this.pages.length;
  }

  // ── Objects ──
  private obj(num: number): Obj | null {
    if (this.cache.has(num)) return this.cache.get(num)!;
    let o: Obj | null = null;
    const at = this.top.get(num);
    if (at != null) {
      const end = this.text.indexOf("endobj", at);
      const s = this.text.indexOf("stream", at);
      if (s !== -1 && (end === -1 || s < end)) {
        let start = s + 6;
        if (this.text[start] === "\r") start++;
        if (this.text[start] === "\n") start++;
        const dict = this.text.slice(at, s);
        const len = num_(this.resolve(val(dict, "Length") ?? ""));
        let stop = len > 0 && start + len <= this.bytes.length ? start + len : this.text.indexOf("endstream", start);
        if (stop < 0) stop = this.bytes.length;
        o = { dict, data: [start, stop] };
      } else {
        o = { dict: this.text.slice(at, end === -1 ? undefined : end) };
      }
    } else if (this.packed.has(num)) {
      o = { dict: this.packed.get(num)! };
    }
    this.cache.set(num, o);
    return o;
  }

  /** "12 0 R" → that object's dictionary (or value); anything else stays as it is. */
  private resolve(v: string): string {
    for (let i = 0; i < 8; i++) {
      const m = /^(\d+)\s+\d+\s+R$/.exec(v.trim());
      if (!m) return v;
      v = this.obj(Number(m[1]))?.dict.trim() ?? "";
    }
    return v;
  }

  private async streamBytes(o: Obj): Promise<Uint8Array | null> {
    if (!o.data) return null;
    const raw = this.bytes.subarray(o.data[0], o.data[1]);
    const filter = filters(this.resolve(val(o.dict, "Filter") ?? ""));
    if (!filter.length) return raw;
    if (filter.length === 1 && filter[0] === "FlateDecode") return inflate(raw);
    return null;
  }

  // ── Pages ──
  private pageDicts() {
    type Inh = { resources?: string; mediaBox?: string };
    const out: { dict: string; inherited: Inh }[] = [];
    const seen = new Set<number>();
    const walk = (num: number, inh: Inh, depth: number) => {
      if (seen.has(num) || depth > 40) return;
      seen.add(num);
      const d = this.obj(num)?.dict ?? "";
      const next: Inh = { resources: val(d, "Resources") ?? inh.resources, mediaBox: val(d, "MediaBox") ?? inh.mediaBox };
      if (/\/Type\s*\/Pages\b/.test(d)) {
        for (const k of refs(this.resolve(val(d, "Kids") ?? ""))) walk(k, next, depth + 1);
      } else if (/\/Type\s*\/Page\b/.test(d)) {
        out.push({ dict: d, inherited: inh });
      }
    };
    const roots = [...this.text.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)];
    const root = roots.length ? this.obj(Number(roots[roots.length - 1][1]))?.dict ?? "" : "";
    const pagesRef = refs(val(root, "Pages") ?? "")[0];
    if (pagesRef != null) walk(pagesRef, {}, 0);
    if (!out.length) {
      // No page tree found: fall back to every page object, in object order.
      const ids = [...new Set([...this.top.keys(), ...this.packed.keys()])].sort((a, b) => a - b);
      for (const id of ids) {
        const d = this.obj(id)?.dict ?? "";
        if (/\/Type\s*\/Page\b/.test(d)) out.push({ dict: d, inherited: {} });
      }
    }
    return out;
  }

  private collectImages(resources: string, images: Map<number, PdfImage>, names: Map<string, number>, depth: number) {
    const xobjects = this.resolve(val(resources, "XObject") ?? "");
    for (const m of xobjects.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
      const id = Number(m[2]);
      const o = this.obj(id);
      if (!o) continue;
      if (/\/Subtype\s*\/Image\b/.test(o.dict)) {
        const width = num_(this.resolve(val(o.dict, "Width") ?? ""));
        const height = num_(this.resolve(val(o.dict, "Height") ?? ""));
        if (Math.min(width, height) < MIN_PHOTO_SIDE || !this.canDecode(o)) continue;
        names.set(m[1], id);
        if (!images.has(id)) images.set(id, { ref: id, width, height });
      } else if (/\/Subtype\s*\/Form\b/.test(o.dict) && depth < 2) {
        // A group of drawings with its own images; their exact place isn't followed.
        this.collectImages(this.resolve(val(o.dict, "Resources") ?? ""), images, new Map(), depth + 1);
      }
    }
  }

  private canDecode(o: Obj): boolean {
    const f = filters(this.resolve(val(o.dict, "Filter") ?? ""));
    if (f.length === 1 && f[0] === "DCTDecode") return true;
    if (f.length === 1 && f[0] === "FlateDecode") {
      const bpc = num_(this.resolve(val(o.dict, "BitsPerComponent") ?? "8"));
      return bpc === 8 && this.components(o) > 0;
    }
    return false;
  }

  /** 3 for RGB, 1 for grey, 0 for anything this can't draw (indexed, CMYK, …). */
  private components(o: Obj): number {
    const cs = this.resolve(val(o.dict, "ColorSpace") ?? "");
    if (/\/DeviceRGB|\/CalRGB/.test(cs)) return 3;
    if (/\/DeviceGray|\/CalGray/.test(cs)) return 1;
    const icc = /\/ICCBased\s+(\d+)\s+\d+\s+R/.exec(cs);
    if (icc) {
      const n = num_(this.resolve(val(this.obj(Number(icc[1]))?.dict ?? "", "N") ?? ""));
      return n === 3 || n === 1 ? n : 0;
    }
    return 0;
  }

  private async pageContent(page: string): Promise<string | null> {
    const c = val(page, "Contents");
    if (!c) return null;
    const ids = c.trim().startsWith("[") ? refs(c) : refs(this.resolve(c).startsWith("[") ? this.resolve(c) : c);
    const parts: string[] = [];
    for (const id of ids) {
      const o = this.obj(id);
      const raw = o && (await this.streamBytes(o));
      if (raw) parts.push(new TextDecoder("latin1").decode(raw));
    }
    return parts.join("\n");
  }

  // ── Photos ──
  /** The image as a JPEG, cropped to `crop` (fractions of the image) if given. */
  async imageJpeg(ref: number, crop?: Box): Promise<Blob | null> {
    const o = this.obj(ref);
    if (!o?.data) return null;
    const f = filters(this.resolve(val(o.dict, "Filter") ?? ""));
    let source: CanvasImageSource & { width: number; height: number };
    let jpeg: Blob | null = null;
    if (f[0] === "DCTDecode") {
      jpeg = new Blob([this.bytes.slice(o.data[0], o.data[1])], { type: "image/jpeg" });
      if (!crop) return jpeg;
      source = await createImageBitmap(jpeg);
    } else {
      const w = num_(this.resolve(val(o.dict, "Width") ?? ""));
      const h = num_(this.resolve(val(o.dict, "Height") ?? ""));
      const comps = this.components(o);
      const raw = await this.streamBytes(o);
      if (!raw || !comps) return null;
      const parms = this.resolve(val(o.dict, "DecodeParms") ?? "");
      const pixels = num_(val(parms, "Predictor") ?? "1") >= 10 ? unPng(raw, w, h, comps) : raw;
      if (pixels.length < w * h * comps) return null;
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let i = 0, j = 0; i < w * h; i++, j += comps) {
        rgba[i * 4] = pixels[j];
        rgba[i * 4 + 1] = pixels[comps === 3 ? j + 1 : j];
        rgba[i * 4 + 2] = pixels[comps === 3 ? j + 2 : j];
        rgba[i * 4 + 3] = 255;
      }
      source = await createImageBitmap(new ImageData(rgba, w, h));
    }
    const c = crop ?? { left: 0, top: 0, right: 1, bottom: 1 };
    const sx = Math.round(c.left * source.width);
    const sy = Math.round(c.top * source.height);
    const sw = Math.max(1, Math.round((c.right - c.left) * source.width));
    const sh = Math.max(1, Math.round((c.bottom - c.top) * source.height));
    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    canvas.getContext("2d")!.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
    if ("close" in source && typeof source.close === "function") source.close();
    const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.9));
    canvas.width = canvas.height = 0;
    return out;
  }

  /**
   * The dish photo Claude saw at `box` on page `page` (1-based), as a JPEG: the photo drawn there, or
   * that part of a scanned page. null when nothing on that page fits.
   */
  async dishPhoto(page: number, box: Box): Promise<Blob | null> {
    const p = this.pages[page - 1];
    if (!p?.images.length) return null;
    const b = clampBox(box);
    const bArea = (b.right - b.left) * (b.bottom - b.top);
    if (bArea < 0.01) return null;
    const placed = p.images.filter((i) => i.place);
    let pick: PdfImage | undefined;
    if (placed.length) {
      let best = 0;
      for (const img of placed) {
        const score = overlap(img.place!, b);
        if (score > best) [best, pick] = [score, img];
      }
      if (best < 0.15) {
        // No close match: maybe the dish is part of a bigger picture, such as a whole scanned page.
        pick = undefined;
        let most = 0.8;
        for (const img of placed) {
          const inside = shared(img.place!, b) / bArea;
          if (inside > most) [most, pick] = [inside, img];
        }
      }
    }
    if (!pick) {
      // Where the images go isn't known: choose by shape.
      const boxAspect = ((b.right - b.left) * p.width) / ((b.bottom - b.top) * p.height);
      pick = [...p.images].sort((x, y) => Math.abs(Math.log(x.width / x.height / boxAspect)) - Math.abs(Math.log(y.width / y.height / boxAspect)))[0];
      const pageAspect = p.width / p.height;
      const looksLikeScan = Math.abs(Math.log(pick.width / pick.height / pageAspect)) < 0.08 && p.images.length === 1;
      if (looksLikeScan && bArea < 0.6) return this.imageJpeg(pick.ref, b);
      return this.imageJpeg(pick.ref);
    }
    const pl = pick.place!;
    const plArea = (pl.right - pl.left) * (pl.bottom - pl.top);
    // A whole scanned page (or a big background picture): cut out just the dish.
    if (plArea > bArea * 1.6) {
      const w = pl.right - pl.left;
      const h = pl.bottom - pl.top;
      const crop = clampBox({
        left: (b.left - pl.left) / w,
        top: (b.top - pl.top) / h,
        right: (b.right - pl.left) / w,
        bottom: (b.bottom - pl.top) / h,
      });
      return this.imageJpeg(pick.ref, crop);
    }
    return this.imageJpeg(pick.ref);
  }
}

// ───────────── Small helpers ─────────────

const num_ = (v: string | undefined) => {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) ? n : 0;
};

const refs = (v: string) => [...v.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
const filters = (v: string) => [...v.matchAll(/\/(\w+)/g)].map((m) => m[1]).filter((f) => f !== "Filter");

/** The raw value of /Key in a dictionary: a nested << >>, an [ array ], a reference, a name or a number. */
function val(dict: string, key: string): string | undefined {
  const re = new RegExp(`/${key}(?=[\\s/<\\[(])`, "g");
  let depth = 0;
  // Only match keys at the top level of this dictionary.
  let m: RegExpExecArray | null;
  while ((m = re.exec(dict))) {
    depth = nesting(dict, m.index);
    if (depth <= 1) break;
  }
  if (!m) return undefined;
  let i = m.index + key.length + 1;
  while (/\s/.test(dict[i] ?? "")) i++;
  if (dict.startsWith("<<", i)) return dict.slice(i, matchEnd(dict, i, "<<", ">>"));
  if (dict[i] === "[") return dict.slice(i, matchEnd(dict, i, "[", "]"));
  const ref = /^\d+\s+\d+\s+R\b/.exec(dict.slice(i, i + 40));
  if (ref) return ref[0];
  const tok = /^(\/[^\s/<>[\]()]+|[-+\d.]+|true|false|null)/.exec(dict.slice(i, i + 200));
  return tok?.[0];
}

/** How many << are open at position `at` (the dictionary itself counts as 1). */
function nesting(s: string, at: number): number {
  let d = 0;
  for (let i = 0; i < at; i++) {
    if (s[i] === "<" && s[i + 1] === "<") (d++, i++);
    else if (s[i] === ">" && s[i + 1] === ">") (d--, i++);
  }
  return d;
}

function matchEnd(s: string, from: number, open: string, close: string): number {
  let d = 0;
  for (let i = from; i < s.length; i++) {
    if (s.startsWith(open, i)) (d++, (i += open.length - 1));
    else if (s.startsWith(close, i)) {
      d--;
      i += close.length - 1;
      if (d === 0) return i + 1;
    }
  }
  return s.length;
}

async function inflate(data: Uint8Array): Promise<Uint8Array | null> {
  try {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

/** Undoes PNG row filters (FlateDecode with /Predictor 10–15). */
function unPng(data: Uint8Array, w: number, h: number, comps: number): Uint8Array {
  const row = w * comps;
  const out = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) {
    const type = data[y * (row + 1)];
    const src = y * (row + 1) + 1;
    const dst = y * row;
    for (let x = 0; x < row; x++) {
      const a = x >= comps ? out[dst + x - comps] : 0;
      const b = y > 0 ? out[dst - row + x] : 0;
      const c = x >= comps && y > 0 ? out[dst - row + x - comps] : 0;
      const raw = data[src + x] ?? 0;
      let v = raw;
      if (type === 1) v = raw + a;
      else if (type === 2) v = raw + b;
      else if (type === 3) v = raw + ((a + b) >> 1);
      else if (type === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[dst + x] = v & 255;
    }
  }
  return out;
}

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];

/** Follows q / Q / cm / Do in a page's drawing instructions to find where each image lands. */
function placeImages(content: string, names: Map<string, number>, images: Map<number, PdfImage>, x0: number, y0: number, pw: number, ph: number) {
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const ops: string[] = [];
  const re = /\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>|\/[^\s/<>[\]()]+|[-+]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'"*]+|\S/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    const t = m[0];
    if (t === "BI") {
      // Inline image: skip its raw bytes.
      const end = content.indexOf("EI", re.lastIndex);
      re.lastIndex = end === -1 ? content.length : end + 2;
      ops.length = 0;
      continue;
    }
    if (/^[-+.\d]/.test(t) || t.startsWith("/")) {
      ops.push(t);
      continue;
    }
    if (t === "q") stack.push(ctm);
    else if (t === "Q") ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (t === "cm" && ops.length >= 6) ctm = mul(ops.slice(-6).map(Number) as M, ctm);
    else if (t === "Do" && ops.length) {
      const id = names.get(ops[ops.length - 1].slice(1));
      const img = id != null ? images.get(id) : undefined;
      if (img && !img.place) {
        const xs = [ctm[4], ctm[4] + ctm[0], ctm[4] + ctm[2], ctm[4] + ctm[0] + ctm[2]];
        const ys = [ctm[5], ctm[5] + ctm[1], ctm[5] + ctm[3], ctm[5] + ctm[1] + ctm[3]];
        img.place = clampBox({
          left: (Math.min(...xs) - x0) / pw,
          right: (Math.max(...xs) - x0) / pw,
          top: 1 - (Math.max(...ys) - y0) / ph,
          bottom: 1 - (Math.min(...ys) - y0) / ph,
        });
      }
    }
    ops.length = 0;
  }
}

function clampBox(b: Box): Box {
  const c = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  const left = c(Math.min(b.left, b.right)), right = c(Math.max(b.left, b.right));
  const top = c(Math.min(b.top, b.bottom)), bottom = c(Math.max(b.top, b.bottom));
  return { left, top, right, bottom };
}

function shared(a: Box, b: Box): number {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return w * h;
}

/** How well two boxes match: shared area over combined area (0–1). */
function overlap(a: Box, b: Box): number {
  const inter = shared(a, b);
  const union = (a.right - a.left) * (a.bottom - a.top) + (b.right - b.left) * (b.bottom - b.top) - inter;
  return union > 0 ? inter / union : 0;
}
