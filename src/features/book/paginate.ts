import type { BookRecipe, ContentsRow } from "../../lib/types";

/** A piece of a recipe that is never split across pages. */
export type Block =
  | { kind: "header" }
  /** The allergy warning, then the photo: straight after the header, or at the top of the next page when
   *  they don't fit. Either can be empty (no height). */
  | { kind: "allergy" }
  | { kind: "photo" }
  | { kind: "ingHeading"; continued: boolean }
  | { kind: "ing"; i: number }
  /** Ingredients laid out in two columns (wide screens); height is the taller column. */
  | { kind: "ingCols"; cols: [number[], number[]]; height: number }
  | { kind: "methodHeading"; continued: boolean }
  | { kind: "step"; i: number }
  /** Where the recipe came from, right under the last step. Empty (no height) for the family's own recipes. */
  | { kind: "source" }
  /** Family notes come in pieces so long notes can run onto the next page: the top of the box with
   *  its heading, one block per note line, and the bottom edge that closes the box on each page. */
  | { kind: "notesHeading"; continued: boolean }
  | { kind: "noteLine"; i: number }
  | { kind: "notesEnd" }
  /** Family ratings card. Its height depends only on the family size and page width. */
  | { kind: "ratings" }
  /** "Goes well with". Same height whatever is linked (see pairings/GoesWellWith). */
  | { kind: "pairs" }
  | { kind: "cook" }
  | { kind: "running" }
  | { kind: "blank" }
  /** The Contents, or the page that opens a chapter or country: its title (or flag, map and count), and its lines (a chapter's heading can be repeated as "Mains, continued") */
  | { kind: "contentsTitle"; continued: boolean }
  | { kind: "contentsRow"; i: number; continued: boolean };

export interface BookPage {
  recipeIndex: number;
  /** 0 = the recipe's first page */
  pageInRecipe: number;
  blocks: Block[];
}

/** Stable key for a block's measured height. */
export function blockKey(recipeIndex: number, b: Block): string {
  switch (b.kind) {
    case "ing":
    case "step":
    case "noteLine":
      return `${recipeIndex}:${b.kind}:${b.i}`;
    case "contentsRow":
      return `${recipeIndex}:${b.kind}:${b.i}:${b.continued ? 1 : 0}`;
    case "contentsTitle":
    case "ingHeading":
    case "methodHeading":
    case "notesHeading":
      return `${recipeIndex}:${b.kind}:${b.continued ? 1 : 0}`;
    case "ingCols":
      return `${recipeIndex}:ingCols:${b.cols[0][0] ?? b.cols[1][0] ?? 0}`;
    default:
      return `${recipeIndex}:${b.kind}`;
  }
}

/** Measuring key for one ingredient at half-page (column) width. */
export function colIngKey(recipeIndex: number, i: number): string {
  return `${recipeIndex}:ingc:${i}`;
}

export interface NoteItem {
  text: string;
  /** The "No notes yet" placeholder */
  placeholder?: boolean;
}

/** The lines shown in Family notes: the recipe's own notes, then notes the family added. */
export function noteItems(r: BookRecipe): NoteItem[] {
  const items: NoteItem[] = [
    ...(r.notes?.split(/\r?\n/).filter((line) => line.trim()) ?? []).map((text) => ({ text })),
    ...(r.family_notes ?? []).map((n) => ({ text: n.body })),
  ];
  return items.length
    ? items
    : [{ text: "No notes yet — the first time we cook it, write down what we changed.", placeholder: true }];
}

/** Every block a recipe can use, so the measurer can size them all. */
export function allBlocks(r: BookRecipe): Block[] {
  if (r.contents) {
    return [
      { kind: "contentsTitle", continued: false },
      { kind: "contentsTitle", continued: true },
      ...r.contents.flatMap((row, i): Block[] => [
        { kind: "contentsRow", i, continued: false },
        ...(row.kind === "section" ? [{ kind: "contentsRow", i, continued: true } as Block] : []),
      ]),
    ];
  }
  return [
    { kind: "header" },
    { kind: "allergy" },
    { kind: "photo" },
    { kind: "running" },
    { kind: "ingHeading", continued: false },
    { kind: "ingHeading", continued: true },
    ...r.ingredients.map((_, i) => ({ kind: "ing", i }) as Block),
    { kind: "methodHeading", continued: false },
    { kind: "methodHeading", continued: true },
    ...r.steps.map((_, i) => ({ kind: "step", i }) as Block),
    { kind: "source" },
    { kind: "notesHeading", continued: false },
    { kind: "notesHeading", continued: true },
    ...noteItems(r).map((_, i) => ({ kind: "noteLine", i }) as Block),
    { kind: "notesEnd" },
    { kind: "pairs" },
    { kind: "ratings" },
    { kind: "cook" },
  ];
}

/**
 * Lays recipes out onto fixed-size pages, like a printer would.
 * - Page 1 of a recipe: header + ingredients. Ingredients that don't fit continue on the next page.
 *   With ingColumns = 2 they fill the left column, then the right ("newspaper" order); when the rest
 *   all fits, the two columns are balanced to end at about the same height.
 * - The method starts on page 2 when the ingredients fit on page 1; otherwise it flows on beneath
 *   the continued ingredients. The credit goes under the last step. Family notes follow it (continuing onto the next page when long),
 *   then "Goes well with", family ratings and the cook button.
 * - With ingColumns = 2 each recipe is laid out both ways and keeps whichever needs fewer
 *   spreads (two columns on a tie), so narrow wide-screens aren't punished by skinny columns.
 * - The Contents, and the page that opens a chapter or country, fill as many pages as they need; a heading
 *   always has its first line under it. In a spread, an opener has the left page and its list starts on the right.
 * - In "spread" mode every recipe uses an even number of pages (a blank page is added if needed),
 *   so each recipe starts on a left page and a page turn always reaches the next recipe's spread.
 */
export function paginate(
  recipes: BookRecipe[],
  heightOf: (key: string) => number,
  available: number,
  mode: "single" | "spread",
  ingColumns: 1 | 2 = 1,
): BookPage[] {
  const out: BookPage[] = [];
  const turns = (n: number) => (mode === "spread" ? Math.ceil(n / 2) : n);

  recipes.forEach((r, ri) => {
    let pages = r.contents ? layoutContents(r.contents, ri, !!r.divider) : layoutRecipe(r, ri, ingColumns);
    if (ingColumns === 2 && !r.contents) {
      const oneColumn = layoutRecipe(r, ri, 1);
      if (turns(oneColumn.length) < turns(pages.length)) pages = oneColumn;
    }
    if (mode === "spread" && pages.length % 2 === 1) pages.push([{ kind: "blank" }]);
    pages.forEach((blocks, pageInRecipe) => out.push({ recipeIndex: ri, pageInRecipe, blocks }));
  });

  return out;

  function layoutContents(rows: ContentsRow[], ri: number, opener: boolean): Block[][] {
    const h = (b: Block) => heightOf(blockKey(ri, b));
    const line = (i: number, continued = false): Block => ({ kind: "contentsRow", i, continued });
    const pages: Block[][] = [[{ kind: "contentsTitle", continued: false }]];
    let used = h(pages[0][0]);
    if (opener && mode === "spread") {
      pages.push([]);
      used = 0;
    }
    let section = -1; // the chapter being listed
    for (let i = 0; i < rows.length; ) {
      // Headings stay with the first line under them.
      const keep = [line(i)];
      let j = i;
      while (rows[j].kind !== "recipe" && rows[j].kind !== "empty" && j + 1 < rows.length) keep.push(line(++j));
      const need = keep.reduce((s, b) => s + h(b), 0);
      if (used + need > available) {
        const top: Block[] = [{ kind: "contentsTitle", continued: true }];
        if (rows[i].kind === "recipe" && section >= 0) top.push(line(section, true));
        pages.push(top);
        used = top.reduce((s, b) => s + h(b), 0);
      }
      pages[pages.length - 1].push(...keep);
      used += need;
      for (let k = i; k <= j; k++) if (rows[k].kind === "section") section = k;
      i = j + 1;
    }
    return pages;
  }

  function layoutRecipe(r: BookRecipe, ri: number, ingColumns: 1 | 2): Block[][] {
    const pages: Block[][] = [];
    let cur: Block[] = [];
    let used = 0;
    const h = (b: Block) => (b.kind === "ingCols" ? b.height : heightOf(blockKey(ri, b)));
    const fits = (...bs: Block[]) => used + bs.reduce((s, b) => s + h(b), 0) <= available;
    const add = (b: Block) => {
      cur.push(b);
      used += h(b);
    };
    const newPage = (...bs: Block[]) => {
      if (cur.length) pages.push(cur);
      cur = [];
      used = 0;
      bs.forEach(add);
    };
    const running: Block = { kind: "running" };

    // Left side: header + ingredients
    newPage({ kind: "header" });
    for (const b of [{ kind: "allergy" }, { kind: "photo" }] as Block[]) {
      if (h(b) === 0) continue;
      if (!fits(b)) newPage(running);
      add(b);
    }
    const ingHeading = (continued: boolean): Block => ({ kind: "ingHeading", continued });
    if (ingColumns === 1) {
      r.ingredients.forEach((_, i) => {
        const ing: Block = { kind: "ing", i };
        if (i === 0) {
          // keep the heading together with at least the first ingredient
          if (fits(ingHeading(false), ing)) add(ingHeading(false));
          else newPage(running, ingHeading(false));
        } else if (!fits(ing)) {
          newPage(running, ingHeading(true));
        }
        add(ing);
      });
    } else if (r.ingredients.length > 0) {
      const ch = (i: number) => heightOf(colIngKey(ri, i));
      let next = 0;
      // keep the heading together with at least the first ingredient
      if (used + h(ingHeading(false)) + ch(0) <= available) add(ingHeading(false));
      else newPage(running, ingHeading(false));
      while (next < r.ingredients.length) {
        const room = available - used;
        // Does everything left fit in two columns of this height?
        const rest = r.ingredients.map((_, i) => i).slice(next);
        const restTotal = rest.reduce((s, i) => s + ch(i), 0);
        let cols: [number[], number[]];
        let height: number;
        const fill = (from: number) => {
          const col: number[] = [];
          let colH = 0;
          let i = from;
          // always take at least one item so a very long line can't stall the layout
          while (i < r.ingredients.length && (col.length === 0 || colH + ch(i) <= room)) {
            col.push(i);
            colH += ch(i);
            i++;
          }
          return { col, colH, nextIdx: i };
        };
        const a = fill(next);
        const b = a.nextIdx < r.ingredients.length ? fill(a.nextIdx) : { col: [], colH: 0, nextIdx: a.nextIdx };
        if (b.nextIdx >= r.ingredients.length && restTotal > 0) {
          // Everything left fits: split so both columns end at about the same height.
          let best = rest.length;
          let bestH = Infinity;
          let left = 0;
          for (let k = 0; k <= rest.length; k++) {
            const tallest = Math.max(left, restTotal - left);
            if (tallest < bestH) {
              bestH = tallest;
              best = k;
            }
            if (k < rest.length) left += ch(rest[k]);
          }
          cols = [rest.slice(0, best), rest.slice(best)];
          height = bestH;
          next = r.ingredients.length;
        } else {
          cols = [a.col, b.col];
          height = Math.max(a.colH, b.colH);
          next = b.nextIdx;
        }
        add({ kind: "ingCols", cols, height });
        if (next < r.ingredients.length) newPage(running, ingHeading(true));
      }
    }

    // Method, notes, cook button. If the ingredients fit on the recipe's first page, the method
    // starts on the next page (the classic ingredients-left / method-right spread). If they ran
    // onto a continued page, the method follows straight on beneath them when there's room,
    // like a real cookbook.
    // The credit stays on the page with the last step.
    const source: Block = { kind: "source" };
    const withSource = (i: number): Block[] => (i === r.steps.length - 1 ? [source] : []);
    const firstStep: Block[] = r.steps.length ? [{ kind: "methodHeading", continued: false }, { kind: "step", i: 0 }, ...withSource(0)] : [];
    if (pages.length === 0 || !fits(...firstStep)) newPage();
    r.steps.forEach((_, i) => {
      const step: Block = { kind: "step", i };
      if (i === 0) {
        add({ kind: "methodHeading", continued: false });
      } else if (!fits(step, ...withSource(i))) {
        newPage(running, { kind: "methodHeading", continued: true });
      }
      add(step);
    });
    if (h(source) > 0) {
      if (!fits(source)) newPage(running);
      add(source);
    }
    // Family notes follow the method and run onto the next page when they're long, like the
    // ingredients and method do. Every page's part of the box is closed with its own bottom edge,
    // so room for that edge is kept before each line.
    const notesHeading = (continued: boolean): Block => ({ kind: "notesHeading", continued });
    const notesEnd: Block = { kind: "notesEnd" };
    const line = (i: number): Block => ({ kind: "noteLine", i });
    // Start the box only if the heading and its first two lines fit (no lonely heading + one line
    // at the foot of a page); otherwise it starts on the next page.
    const items = noteItems(r);
    const opening = items.slice(0, 2).map((_, i) => line(i));
    if (!fits(notesHeading(false), ...opening, notesEnd)) newPage(running);
    add(notesHeading(false));
    items.forEach((_, i) => {
      if (i > 0 && !fits(line(i), notesEnd)) {
        add(notesEnd);
        newPage(running, notesHeading(true));
      }
      add(line(i));
    });
    add(notesEnd);

    const pairs: Block = { kind: "pairs" };
    if (!fits(pairs)) newPage(running);
    add(pairs);

    // Ratings and the cook button stay together. On a short page (a tablet held sideways) the two are
    // too tall for one page, so the cook button goes first, under "Goes well with".
    const ratings: Block = { kind: "ratings" };
    const cook: Block = { kind: "cook" };
    const together = h(running) + h(ratings) + h(cook) <= available;
    for (const group of together ? [[ratings, cook]] : [[cook], [ratings]]) {
      if (!fits(...group)) newPage(running);
      group.forEach(add);
    }
    pages.push(cur);
    return pages;
  }
}
