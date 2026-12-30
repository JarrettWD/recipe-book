import test from "node:test";
import assert from "node:assert/strict";
import { contentsRows, sectionRows } from "../src/features/book/contentsRows.ts";
import { allBlocks, paginate, type Block } from "../src/features/book/paginate.ts";
import type { BookRecipe } from "../src/lib/types.ts";

const recipe = (id: string, title = id): BookRecipe =>
  ({ id, title, ingredients: [], steps: [], notes: null, family_notes: [], weeknight_tags: ["quick"], origin_country: "PE" }) as unknown as BookRecipe;

test("Contents: every chapter in book order, empty ones too, and recipes with no chapter last", () => {
  const list = [recipe("a"), recipe("b"), recipe("x")];
  const rows = contentsRows(
    [{ id: "m", label: "Mains", colour: "#111", page: 0 }, { id: "d", label: "Drinks", colour: "#222", page: undefined }],
    { list, sectionOf: ["m", "m", ""], favourites: new Set(["b"]), offset: 1 });
  assert.deepEqual(rows.map((r) => ("text" in r ? r.text : r.kind === "recipe" ? `${r.title}@${r.index}${r.favourite ? "*" : ""}` : "-")),
    ["Mains", "a@1", "b@2*", "Drinks", "-", "Uncategorised", "x@3"]);
});

test("Contents, Cuisine view: a continent once, and no lines for divider pages", () => {
  const list = [{ ...recipe("divider-JP"), divider: { country: "JP", continent: "Asia" } }, recipe("j"), recipe("k")] as BookRecipe[];
  const s = (id: string, page: number) => ({ id, label: id, colour: "#111", group: "Asia", page });
  assert.deepEqual(contentsRows([s("JP", 0), s("KR", 2)], { list, sectionOf: ["JP", "JP", "KR"], favourites: new Set(), offset: 1 }).map((r) => r.kind),
    ["group", "section", "recipe", "section", "recipe"]);
});

test("a long Contents flows onto more pages: nothing lost, too tall, or left as a lonely heading", () => {
  const list = Array.from({ length: 90 }, (_, i) => recipe(`r${i}`));
  const sections = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, label: `s${i}`, colour: "#111", group: `g${i >> 2}`, page: i * 10 }));
  const contents = contentsRows(sections, { list, sectionOf: list.map((_, i) => `s${Math.floor(i / 10)}`), favourites: new Set(), offset: 1 });
  const front = { ...recipe("contents"), contents } as BookRecipe;
  const height = (key: string) => (key.includes("contentsRow") ? 48 : key.includes("contentsTitle") ? 40 : 10);
  for (const available of [180, 301, 600, 999]) {
    for (const mode of ["single", "spread"] as const) {
      const pages = paginate([front, ...list], height, available, mode, 2).filter((p) => p.recipeIndex === 0);
      const lines = pages.map((p) => p.blocks.filter((b): b is Extract<Block, { kind: "contentsRow" }> => b.kind === "contentsRow"));
      assert.deepEqual(lines.flat().filter((b) => !b.continued).map((b) => b.i), contents.map((_, i) => i));
      if (mode === "spread") assert.equal(pages.length % 2, 0);
      pages.forEach((p, n) => {
        assert.ok(p.blocks.reduce((sum, b) => sum + (b.kind === "contentsRow" ? 48 : b.kind === "contentsTitle" ? 40 : 0), 0) <= Math.max(available, 40 + 3 * 48));
        const last = lines[n].at(-1);
        if (last) assert.equal(contents[last.i].kind, "recipe");
      });
    }
  }
  assert.equal(allBlocks(front).length, 2 + contents.length + sections.length);
});

test("a chapter's opener: its own page first, a long list flows on, and it always takes whole spreads", () => {
  const list = Array.from({ length: 30 }, (_, i) => recipe(`r${i}`));
  const entries = { list, sectionOf: list.map(() => "m"), favourites: new Set<string>(), offset: 1 };
  const heading = { kind: "section", text: "In this chapter", colour: "#111", index: undefined } as const;
  const opener = (id: string) => ({ ...recipe("divider-m"), divider: { colour: "#111", country: null, continent: null }, contents: [heading, ...sectionRows(id, entries)] }) as BookRecipe;
  const height = (key: string) => (key.includes("contentsTitle:0") ? 200 : 48);
  const kinds = (r: BookRecipe, mode: "single" | "spread") => paginate([r], height, 600, mode, 1).map((p) => p.blocks.length);
  assert.deepEqual(kinds(opener("m"), "spread"), [1, 12, 12, 11]); // title | heading + 11 | 2 headings + 10 | 2 + 9
  assert.deepEqual(kinds(opener("m"), "single"), [9, 12, 12, 5]);
  assert.deepEqual(kinds(opener("empty"), "single"), [3]); // title, heading, "No recipes yet"
  assert.deepEqual(kinds(opener("empty"), "spread"), [1, 2]);
});

test("the credit sits right under the last step, on the same page, and takes no block when there's none", () => {
  const r = { ...recipe("r"), ingredients: [{ item: "x" }], steps: Array.from({ length: 7 }, (_, i) => ({ n: i + 1, text: "s" })) } as unknown as BookRecipe;
  for (const mode of ["single", "spread"] as const) for (let available = 200; available < 700; available += 7) {
    const pages = paginate([r], (k) => (k.endsWith(":source") ? 36 : 50), available, mode, 1);
    const page = pages.find((p) => p.blocks.some((b) => b.kind === "source"))!.blocks;
    const at = page.findIndex((b) => b.kind === "source");
    assert.deepEqual(page[at - 1], { kind: "step", i: 6 });
    assert.ok(!paginate([r], (k) => (k.endsWith(":source") ? 0 : 50), available, mode, 1).some((p) => p.blocks.some((b) => b.kind === "source")));
  }
});
