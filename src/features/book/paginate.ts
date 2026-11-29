import type { BookRecipe } from "../../lib/types";

/** A piece of a recipe that is never split across pages. */
export type Block =
  | { kind: "header" }
  | { kind: "ingHeading"; continued: boolean }
  | { kind: "ing"; i: number }
  | { kind: "methodHeading"; continued: boolean }
  | { kind: "step"; i: number }
  | { kind: "notes" }
  | { kind: "cook" }
  | { kind: "running" }
  | { kind: "blank" };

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
      return `${recipeIndex}:${b.kind}:${b.i}`;
    case "ingHeading":
    case "methodHeading":
      return `${recipeIndex}:${b.kind}:${b.continued ? 1 : 0}`;
    default:
      return `${recipeIndex}:${b.kind}`;
  }
}

/** Every block a recipe can use, so the measurer can size them all. */
export function allBlocks(r: BookRecipe): Block[] {
  return [
    { kind: "header" },
    { kind: "running" },
    { kind: "ingHeading", continued: false },
    { kind: "ingHeading", continued: true },
    ...r.ingredients.map((_, i) => ({ kind: "ing", i }) as Block),
    { kind: "methodHeading", continued: false },
    { kind: "methodHeading", continued: true },
    ...r.steps.map((_, i) => ({ kind: "step", i }) as Block),
    { kind: "notes" },
    { kind: "cook" },
  ];
}

/**
 * Lays recipes out onto fixed-size pages, like a printer would.
 * - Page 1 of a recipe: header + ingredients. Ingredients that don't fit continue on the next page.
 * - The method always starts on a fresh page, followed by Family notes and the cook button.
 * - In "spread" mode every recipe uses an even number of pages (a blank page is added if needed),
 *   so each recipe starts on a left page and a page turn always reaches the next recipe's spread.
 */
export function paginate(
  recipes: BookRecipe[],
  heightOf: (key: string) => number,
  available: number,
  mode: "single" | "spread",
): BookPage[] {
  const out: BookPage[] = [];

  recipes.forEach((r, ri) => {
    const pages: Block[][] = [];
    let cur: Block[] = [];
    let used = 0;
    const h = (b: Block) => heightOf(blockKey(ri, b));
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
    r.ingredients.forEach((_, i) => {
      const ing: Block = { kind: "ing", i };
      if (i === 0) {
        // keep the heading together with at least the first ingredient
        if (fits({ kind: "ingHeading", continued: false }, ing)) add({ kind: "ingHeading", continued: false });
        else newPage(running, { kind: "ingHeading", continued: false });
      } else if (!fits(ing)) {
        newPage(running, { kind: "ingHeading", continued: true });
      }
      add(ing);
    });

    // Right side: method, notes, cook button — always starting on a fresh page
    newPage();
    r.steps.forEach((_, i) => {
      const step: Block = { kind: "step", i };
      if (i === 0) {
        add({ kind: "methodHeading", continued: false });
      } else if (!fits(step)) {
        newPage(running, { kind: "methodHeading", continued: true });
      }
      add(step);
    });
    const notes: Block = { kind: "notes" };
    const cook: Block = { kind: "cook" };
    if (!fits(notes, cook)) newPage(running);
    add(notes);
    add(cook);
    pages.push(cur);

    if (mode === "spread" && pages.length % 2 === 1) pages.push([{ kind: "blank" }]);

    pages.forEach((blocks, pageInRecipe) => out.push({ recipeIndex: ri, pageInRecipe, blocks }));
  });

  return out;
}
