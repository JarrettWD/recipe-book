import type { BookRecipe, ContentsRow } from "../../lib/types";

/** The Contents' id, and so its address: /book/contents */
export const CONTENTS_ID = "contents";

interface Part {
  id: string;
  label: string;
  colour: string;
  group?: string;
  page: number | undefined;
}
/** The book's entries, and which chapter (or country) each is in: "" for a recipe with no chapter */
interface Entries {
  list: BookRecipe[];
  sectionOf: string[];
  /** Ids of the recipes in Family Favourites */
  favourites: Set<string>;
  /** How many entries come before these (the Contents itself) */
  offset: number;
}

/** One chapter's (or country's) recipes, in book order, or "No recipes yet". */
export function sectionRows(id: string, { list, sectionOf, favourites, offset }: Entries): ContentsRow[] {
  const rows = list.flatMap((r, i): ContentsRow[] =>
    sectionOf[i] !== id || r.divider ? [] : [{
      kind: "recipe", title: r.title, variation: r.variation_name ?? null, tags: r.weeknight_tags ?? [],
      country: r.origin_country ?? null, favourite: favourites.has(r.id), index: i + offset,
    }]);
  return rows.length ? rows : [{ kind: "empty" }];
}

/** The lines of the Contents: each chapter (or continent and country) with its recipes under it. */
export function contentsRows(sections: Part[], entries: Entries): ContentsRow[] {
  const rows = sections.flatMap((s, i): ContentsRow[] => [
    ...(s.group && s.group !== sections[i - 1]?.group ? [{ kind: "group", text: s.group } as ContentsRow] : []),
    { kind: "section", text: s.label, colour: s.colour, index: s.page == null ? undefined : s.page + entries.offset },
    ...sectionRows(s.id, entries),
  ]);
  // Recipes with no chapter are at the end of the book.
  const loose = entries.sectionOf.indexOf("");
  if (loose >= 0) rows.push({ kind: "section", text: "Uncategorised", colour: "#C9B48D", index: loose + entries.offset }, ...sectionRows("", entries));
  return rows;
}
