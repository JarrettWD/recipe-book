import { supabase } from "./supabase";
import { kb, PhotoError, setRecipePhoto, uploadWithRetry } from "./photos";
import { callReader, SOURCES_BUCKET } from "./recipeScans";
import type { Box } from "./pdfImages";
import type { Extraction, Ingredient, Step } from "./types";
import { tidyExtraction, tidyIngredients } from "./units";
import { askOrigin } from "../features/passport/api";
import { countryByCode } from "../features/passport/countries";
import { cleanWeeknightTags } from "./weeknight";

/*
 * Adding recipes from a PDF: a single recipe, or a whole family book.
 *
 * 1. The PDF is uploaded once, as it is, to the private recipe-sources bucket at
 *    <household>/pdfs/<batch>/original.pdf — kept for good, so "See the original" can open it.
 * 2. "find": Claude lists the recipes in it (pages, who it's credited to, where a dish photo is).
 * 3. "read": each recipe is read on its own. The first read is done alone, then two at a time — the
 *    PDF is cached by then, so the rest are quicker.
 */

export const MAX_PDF_MB = 20;
const FIND_TIMEOUT_MS = 180_000;
const READ_TIMEOUT_MS = 180_000;

export interface FoundRecipe {
  title: string;
  first_page: number;
  last_page: number;
  credit: string | null;
  dish_photo: (Box & { page: number }) | null;
}

export const pagesLabel = (r: { first_page: number; last_page: number }) =>
  r.first_page === r.last_page ? `p. ${r.first_page}` : `pp. ${r.first_page}–${r.last_page}`;

/** True for a .pdf, whatever the phone says its type is. */
export const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

/** Uploads the PDF (one automatic retry). Returns where it's stored. */
export async function uploadPdf(file: File, householdId: string, onPercent: (p: number, attempt: number) => void): Promise<string> {
  const blob = file.type === "application/pdf" ? file : new Blob([file], { type: "application/pdf" });
  const { path } = await uploadWithRetry(
    `${householdId}/pdfs/${crypto.randomUUID()}/original.pdf`,
    blob,
    (p) => onPercent(p.percent ?? 0, p.attempt ?? 1),
    { bucket: SOURCES_BUCKET, newNameOnRetry: true },
  );
  return path;
}

export async function findRecipes(path: string, lines: string[]): Promise<FoundRecipe[]> {
  const { data } = await callReader<{ recipes: FoundRecipe[] }>({ pdf: path, mode: "find" }, FIND_TIMEOUT_MS, "finding the recipes in the PDF", lines);
  return data.recipes;
}

export async function readPdfRecipe(path: string, r: FoundRecipe, family: boolean, lines: string[]): Promise<Extraction> {
  const { data } = await callReader<Extraction>(
    { pdf: path, mode: "read", title: r.title, first_page: r.first_page, last_page: r.last_page, family },
    READ_TIMEOUT_MS,
    `reading “${r.title}” (${pagesLabel(r)})`,
    lines,
  );
  // Who it's credited to goes first in its notes (shown in Family notes).
  if (r.credit) {
    const line = /^(from|by)\b/i.test(r.credit) ? `${r.credit}.` : `From ${r.credit}.`;
    data.notes = [line, data.notes].filter(Boolean).join("\n");
  }
  return tidyExtraction(data);
}

export const fileLine = (f: File) => `file: ${f.name} · ${kb(f.size)} · ${f.type || "no type"}`;

// ───────────── Saving ─────────────

export interface DraftToSave {
  title: string;
  servings: number | null;
  prep_min: number | null;
  cook_min: number | null;
  total_min: number | null;
  ingredients: Ingredient[];
  steps: Step[];
  tags: string[];
  notes: string;
  chapter_id: string;
  origin_country?: string | null;
  origin_label?: string;
  weeknight_tags?: string[];
}

/** A draft straight from what Claude read (for "Save all that look right"). */
export function draftFrom(x: Extraction, chapterId: string): DraftToSave {
  return {
    title: x.title ?? "",
    servings: x.servings,
    prep_min: x.prep_min,
    cook_min: x.cook_min,
    total_min: x.total_min,
    ingredients: x.ingredients ?? [],
    steps: x.steps ?? [],
    tags: x.tags ?? [],
    notes: x.notes ?? "",
    chapter_id: chapterId,
    origin_country: x.origin_country ?? null,
    origin_label: x.origin_label ?? "",
    weeknight_tags: cleanWeeknightTags(x.weeknight_tags),
  };
}

/**
 * Saves an imported recipe, then where it came from (rows for recipe_sources, without recipe_id),
 * then its "Our result" photo if one was chosen. A recipe that saved is never undone: a failed
 * source link or photo comes back as `warning`.
 */
export async function saveImported(
  profile: { id: string; household_id: string },
  d: DraftToSave,
  sources: Record<string, unknown>[],
  photo?: Blob | null,
): Promise<{ id: string; warning?: string }> {
  const { data: recipe, error } = await supabase
    .from("recipes")
    .insert({
      household_id: profile.household_id,
      chapter_id: d.chapter_id,
      title: d.title.trim(),
      servings: d.servings,
      prep_min: d.prep_min,
      cook_min: d.cook_min,
      total_min: d.total_min,
      ingredients: tidyIngredients(d.ingredients.filter((i) => i.item.trim())),
      steps: d.steps.filter((s) => s.text.trim()).map((s, i) => ({ ...s, n: i + 1 })),
      tags: d.tags,
      notes: d.notes.trim() || null,
      ...originRow(d),
      weeknight_tags: cleanWeeknightTags(d.weeknight_tags),
      created_by: profile.id,
    })
    .select("id")
    .single();
  if (recipe && d.origin_country) void askOrigin(recipe.id, "fact"); // its fun fact, in the background
  if (error || !recipe) throw new PhotoError(`Couldn't save “${d.title}”: ${error?.message ?? "unknown error"}`, `${error?.code ?? ""} ${error?.details ?? ""}`);

  const warnings: string[] = [];
  if (sources.length) {
    const { error: sourceErr } = await supabase.from("recipe_sources").insert(sources.map((s) => ({ ...s, recipe_id: recipe.id })));
    if (sourceErr) warnings.push(`the original wasn't linked to it (${sourceErr.message})`);
  }
  if (photo) {
    try {
      await setRecipePhoto({ id: recipe.id, household_id: profile.household_id, hero_image_path: null }, new File([photo], "dish.jpg", { type: "image/jpeg" }));
    } catch (e) {
      warnings.push(`its photo wasn't added (${(e as Error).message})`);
    }
  }
  return { id: recipe.id, warning: warnings.length ? `Saved, but ${warnings.join(" and ")}.` : undefined };
}

/** Where an imported recipe is from (a known country only; the label falls back to its name). */
export function originRow(d: { origin_country?: string | null; origin_label?: string }) {
  const c = countryByCode(d.origin_country);
  return { origin_country: c?.code ?? null, origin_label: c ? d.origin_label?.trim().slice(0, 60) || c.name : null };
}

/** The recipe_sources row for a recipe read from a PDF. */
export const pdfSource = (path: string, r: FoundRecipe, x: Extraction) => ({
  kind: "pdf",
  storage_path: path,
  page_range: r.first_page === r.last_page ? `${r.first_page}` : `${r.first_page}-${r.last_page}`,
  raw_extraction: x,
  confidence: x.uncertain?.length ? 0.6 : 0.85,
});
