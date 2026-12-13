/*
 * Recipe search, all in the app (no database change): every recipe's searchable text is prepared
 * once, then each keystroke just scans it (about 6 ms for 500 large recipes in testing).
 *
 * Matching ignores capitals and accents ("creme" finds "Crème") and matches parts of words ("chick"
 * finds "chicken"). Every word typed must appear somewhere in the recipe; the best matches come first
 * (in the title, at the start of a word, more of the words in one place).
 */

export type FieldKind = "title" | "chapter" | "tag" | "ingredient" | "note";

interface Field {
  kind: FieldKind;
  text: string;
  /** Lower-case, accents removed */
  norm: string;
  /** For each character of `norm`, where it came from in `text` (so highlights land on the real letters) */
  map: number[];
}

export interface Searchable {
  id: string;
  fields: Field[];
}

/** A range of the original text to highlight: [start, end) */
export type Range = [number, number];

export interface MatchPart {
  kind: FieldKind;
  text: string;
  ranges: Range[];
}

export interface Hit {
  id: string;
  score: number;
  /** The title, with highlights where it matched (may be none) */
  title: MatchPart;
  /** Up to two other places that matched, e.g. an ingredient line */
  parts: MatchPart[];
}

const MARKS = /[̀-ͯ]/g;
const SPECIAL: Record<string, string> = { "œ": "oe", "æ": "ae", "ß": "ss", "ø": "o", "ł": "l", "’": "'", "‘": "'" };

/** Lower-case and accent-free, keeping a map back to the original characters. */
function normalise(text: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const lower = text[i].toLowerCase();
    const n = SPECIAL[lower] ?? lower.normalize("NFD").replace(MARKS, "");
    for (let k = 0; k < n.length; k++) map.push(i);
    norm += n;
  }
  return { norm, map };
}

/** The words of a search, normalised; empty words dropped. */
export function searchTerms(query: string): string[] {
  return [...new Set(normalise(query).norm.split(/[\s,]+/).filter(Boolean))];
}

export function field(kind: FieldKind, text: string | null | undefined): Field | null {
  const t = text?.trim();
  if (!t) return null;
  return { kind, text: t, ...normalise(t) };
}

export function makeSearchable(id: string, fields: (Field | null)[]): Searchable {
  return { id, fields: fields.filter((f): f is Field => !!f) };
}

const isWordStart = (s: string, at: number) => at === 0 || !/[\p{L}\p{N}]/u.test(s[at - 1]);

/** Every place each term appears in a field, as ranges of the original text. */
function find(f: Field, terms: string[]): { ranges: Range[]; found: Set<string>; starts: number } {
  const ranges: Range[] = [];
  const found = new Set<string>();
  let starts = 0;
  for (const t of terms) {
    let from = 0;
    for (;;) {
      const at = f.norm.indexOf(t, from);
      if (at < 0) break;
      found.add(t);
      if (isWordStart(f.norm, at)) starts++;
      ranges.push([f.map[at], f.map[at + t.length - 1] + 1]);
      from = at + t.length;
    }
  }
  return { ranges: merge(ranges), found, starts };
}

function merge(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([...r] as Range);
  }
  return out;
}

const WEIGHT: Record<FieldKind, number> = { title: 12, chapter: 5, tag: 5, ingredient: 4, note: 2 };
const ORDER: Record<FieldKind, number> = { ingredient: 0, tag: 1, chapter: 2, note: 3, title: 4 };

/** Searches the prepared recipes. Returns matches, best first. */
export function search(items: Searchable[], terms: string[], limit = 60): Hit[] {
  if (!terms.length) return [];
  const hits: Hit[] = [];
  for (const item of items) {
    const all = new Set<string>();
    let score = 0;
    let title: MatchPart | null = null;
    let titleFound = new Set<string>();
    const others: (MatchPart & { found: Set<string>; starts: number })[] = [];
    for (const f of item.fields) {
      const { ranges, found, starts } = find(f, terms);
      if (f.kind === "title") {
        title = { kind: "title", text: f.text, ranges };
        titleFound = found;
      }
      if (!found.size) continue;
      found.forEach((t) => all.add(t));
      // More of the words in one place, and matches at the start of words, count for more.
      score += (WEIGHT[f.kind] * (found.size + starts * 0.5)) / (f.kind === "note" ? 2 : 1);
      if (f.kind !== "title") others.push({ kind: f.kind, text: f.text, ranges, found, starts });
    }
    if (!title || all.size < terms.length) continue; // every word must appear somewhere
    if (normalise(title.text).norm.startsWith(terms.join(" "))) score += 15;

    // Show the places that explain the match best: first those with words the title doesn't have,
    // then those with more of the words, at the start of words, and ingredients before notes.
    const adds = (p: { found: Set<string> }) => [...p.found].filter((t) => !titleFound.has(t)).length;
    others.sort((a, b) => adds(b) - adds(a) || b.found.size - a.found.size || b.starts - a.starts || ORDER[a.kind] - ORDER[b.kind]);
    // Title has every word: one supporting line is enough. Otherwise up to two.
    const parts = titleFound.size === terms.length ? others.slice(0, 1) : others.slice(0, 2);
    hits.push({ id: item.id, score, title, parts: parts.map(({ kind, text, ranges }) => ({ kind, text, ranges })) });
  }
  return hits.sort((a, b) => b.score - a.score || a.title.text.localeCompare(b.title.text)).slice(0, limit);
}

/** Splits text into plain and highlighted pieces. Long notes are trimmed around the first match. */
export function pieces(part: MatchPart, maxLen = Infinity): { text: string; hit: boolean }[] {
  let { text } = part;
  let ranges = part.ranges;
  if (text.length > maxLen && ranges.length) {
    const start = Math.max(0, Math.min(ranges[0][0] - 30, text.length - maxLen));
    const end = Math.min(text.length, start + maxLen);
    text = (start > 0 ? "…" : "") + text.slice(start, end) + (end < part.text.length ? "…" : "");
    const shift = start > 0 ? start - 1 : 0;
    ranges = ranges
      .map(([a, b]) => [a - shift, b - shift] as Range)
      .filter(([a, b]) => a >= (start > 0 ? 1 : 0) && b <= text.length);
  } else if (text.length > maxLen) {
    text = text.slice(0, maxLen) + "…";
  }
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a > at) out.push({ text: text.slice(at, a), hit: false });
    out.push({ text: text.slice(a, b), hit: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

// ───────────── Recent searches (this device) ─────────────
const RECENT_KEY = "recipe-search-recent";

export function recentSearches(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((s) => typeof s === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function rememberSearch(query: string): string[] {
  const q = query.trim().replace(/\s+/g, " ");
  if (!q) return recentSearches();
  const key = normalise(q).norm;
  const list = [q, ...recentSearches().filter((s) => normalise(s).norm !== key)].slice(0, 5);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* private mode: just not remembered */
  }
  return list;
}

export function forgetSearches() {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    /* nothing to do */
  }
}
