import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { Chapter, Extraction } from "../../lib/types";
import { ReviewForm, type Draft } from "./ReviewForm";
import { pickableChapters } from "../../lib/chapters";

export function Component() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<"idle" | "reading" | "saving">("idle");
  const [error, setError] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<Extraction | null>(null);
  const [sourceUrl, setSourceUrl] = useState("");
  const [chapters, setChapters] = useState<Chapter[]>([]);

  useEffect(() => {
    // Family Favourites fills itself from ratings, so it isn't offered as a chapter to file in.
    supabase
      .from("chapters")
      .select("*")
      .order("sort_order")
      .then(({ data }) => setChapters(pickableChapters((data as Chapter[]) ?? [])));
  }, []);

  if (!canEdit(profile)) {
    return <p className="p-6">Only the book's owner or editors can import recipes.</p>;
  }

  async function readRecipe(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setExtraction(null);
    setStatus("reading");
    const { data, error } = await supabase.functions.invoke<Extraction>("extract-recipe", {
      body: { url: url.trim() },
    });
    setStatus("idle");
    if (error) {
      // The function returns { error: "friendly message" } with a non-200 status.
      let message = error.message;
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") {
        try {
          message = (await ctx.json()).error ?? message;
        } catch {
          /* keep default */
        }
      }
      setError(message);
      return;
    }
    setSourceUrl(url.trim());
    setExtraction(data);
  }

  async function save(draft: Draft) {
    if (!profile || !extraction) return;
    if (!chapters.some((c) => c.id === draft.chapter_id)) return setError("Pick a chapter before saving.");
    setStatus("saving");
    setError(null);
    const { data: recipe, error: recipeErr } = await supabase
      .from("recipes")
      .insert({
        household_id: profile.household_id,
        chapter_id: draft.chapter_id,
        title: draft.title.trim(),
        servings: draft.servings,
        prep_min: draft.prep_min,
        cook_min: draft.cook_min,
        total_min: draft.total_min,
        ingredients: draft.ingredients.filter((i) => i.item.trim()),
        steps: draft.steps.filter((s) => s.text.trim()).map((s, i) => ({ ...s, n: i + 1 })),
        tags: draft.tags,
        notes: draft.notes.trim() || null,
        created_by: profile.id,
      })
      .select("id")
      .single();
    if (recipeErr || !recipe) {
      setStatus("idle");
      setError(`Couldn't save the recipe: ${recipeErr?.message ?? "unknown error"}`);
      return;
    }
    const { error: sourceErr } = await supabase.from("recipe_sources").insert({
      recipe_id: recipe.id,
      kind: "url",
      url: sourceUrl,
      raw_extraction: extraction,
      confidence: extraction.extraction_method === "json-ld" ? 0.9 : 0.7,
    });
    setStatus("idle");
    if (sourceErr) {
      setError(`Recipe saved, but its source link wasn't: ${sourceErr.message}`);
      return;
    }
    navigate(`/book/${recipe.id}`);
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <h2 className="text-3xl font-semibold">Import a recipe</h2>
      <p className="mt-1 text-ink-soft">Paste a link to a recipe page. You'll check everything before it goes in the book.</p>

      <form onSubmit={readRecipe} className="mt-5 flex flex-col gap-3 sm:flex-row">
        <label htmlFor="url" className="sr-only">Recipe link</label>
        <input
          id="url"
          type="url"
          inputMode="url"
          required
          placeholder="https://www.example.com/beef-stew/"
          className="field flex-1 text-lg"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <button type="submit" className="btn-primary text-lg" disabled={status !== "idle"}>
          {status === "reading" ? "Reading recipe…" : "Read recipe"}
        </button>
      </form>

      {status === "reading" && (
        <p className="mt-4 text-ink-soft" role="status">
          Reading the page and rewriting the method — this usually takes 10–40 seconds.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">
          {error}
        </p>
      )}

      {extraction && (
        <ReviewForm
          key={sourceUrl}
          extraction={extraction}
          sourceUrl={sourceUrl}
          chapters={chapters}
          saving={status === "saving"}
          onSave={save}
          onCancel={() => setExtraction(null)}
        />
      )}
    </div>
  );
}
