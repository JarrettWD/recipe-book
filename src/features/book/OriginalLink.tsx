import { useState } from "react";
import type { BookRecipe } from "../../lib/types";
import { PhotoViewer } from "../../components/PhotoViewer";
import { sourcePhotoLinks } from "../../lib/recipeScans";

/**
 * "See the original" on a recipe page, for recipes added from photos: opens the photo(s) of the
 * original card or page, in order. Everyone in the family can look; nothing shows for other recipes.
 * The icon and text ignore pointer events so a tap on a book page lands on the button itself.
 */
export function OriginalLink({ recipe, className = "" }: { recipe: BookRecipe; className?: string }) {
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [state, setState] = useState<"idle" | "opening" | "failed">("idle");
  const paths = (recipe.recipe_sources ?? [])
    .filter((s) => s.kind === "photo" && s.storage_path)
    .sort((a, b) => parseInt(a.page_range ?? "0") - parseInt(b.page_range ?? "0"))
    .map((s) => s.storage_path!);
  if (!paths.length) return null;

  async function open() {
    setState("opening");
    try {
      const links = await sourcePhotoLinks(paths);
      if (!links.length) throw new Error("no links");
      setPhotos(links);
      setState("idle");
    } catch {
      setState("failed");
    }
  }

  return (
    <>
      <button type="button" onClick={open} disabled={state === "opening"}
        aria-label={`See the original of ${recipe.title}${paths.length > 1 ? ` (${paths.length} photos)` : ""}`}
        className={`tap inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rule bg-paper px-3 text-base font-semibold tracking-normal text-ink normal-case hover:bg-paper-deep ${className}`}>
        <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none size-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="3" width="16" height="18" rx="2" />
          <path d="M8 8h8M8 12h8M8 16h5" />
        </svg>
        <span className="pointer-events-none">
          {state === "opening" ? "Opening…" : state === "failed" ? "Couldn't open — try again" : "See the original"}
        </span>
      </button>
      {photos && <PhotoViewer photos={photos} title={recipe.title} onClose={() => setPhotos(null)} />}
    </>
  );
}
