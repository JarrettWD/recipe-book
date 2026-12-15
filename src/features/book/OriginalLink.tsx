import { useState } from "react";
import type { BookRecipe } from "../../lib/types";
import { PhotoViewer } from "../../components/PhotoViewer";
import { sourcePhotoLinks } from "../../lib/recipeScans";

/**
 * "See the original" on a recipe page, for recipes added from photos or a PDF. Photos open in the
 * zoomable viewer, in order; a PDF opens in the phone's or browser's PDF viewer at the recipe's first
 * page. Recipes read from a YouTube video get "Watch the video" instead. Everyone in the family can look;
 * nothing shows for other recipes. The icon and text ignore
 * pointer events so a tap on a book page lands on the button itself.
 */
export function OriginalLink({ recipe, className = "" }: { recipe: BookRecipe; className?: string }) {
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [state, setState] = useState<"idle" | "opening" | "failed">("idle");
  const sources = recipe.recipe_sources ?? [];
  const paths = sources
    .filter((s) => s.kind === "photo" && s.storage_path)
    .sort((a, b) => parseInt(a.page_range ?? "0") - parseInt(b.page_range ?? "0"))
    .map((s) => s.storage_path!);
  const pdf = sources.find((s) => s.kind === "pdf" && s.storage_path);
  const video = sources.find((s) => s.kind === "url" && /^https:\/\/([\w-]+\.)?(youtube\.com|youtu\.be)\//i.test(s.url ?? ""));
  const look = `tap inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rule bg-paper px-3 text-base font-semibold tracking-normal text-ink normal-case hover:bg-paper-deep ${className}`;
  if (!paths.length && !pdf) {
    return video ? (
      <a href={video.url!} target="_blank" rel="noopener noreferrer" draggable={false} aria-label={`Watch the video of ${recipe.title} on YouTube`} className={look}>
        <span className="pointer-events-none"><span aria-hidden>▶</span> Watch the video</span>
      </a>
    ) : null;
  }
  const firstPage = pdf ? parseInt(pdf.page_range ?? "1") || 1 : 1;
  const pages = pdf?.page_range?.includes("-") ? `pp. ${pdf.page_range.replace("-", "–")}` : `p. ${firstPage}`;

  async function open() {
    setState("opening");
    // Opened before waiting for the link, so phones don't block it as a pop-up.
    const tab = pdf ? window.open("", "_blank") : null;
    try {
      const links = await sourcePhotoLinks(pdf ? [pdf.storage_path!] : paths);
      if (!links.length) throw new Error("no links");
      if (pdf) {
        const url = `${links[0]}#page=${firstPage}`;
        if (tab) tab.location.href = url;
        else window.location.href = url;
      } else {
        setPhotos(links);
      }
      setState("idle");
    } catch {
      tab?.close();
      setState("failed");
    }
  }

  const label = pdf ? `See the original of ${recipe.title} (PDF, ${pages})` : `See the original of ${recipe.title}${paths.length > 1 ? ` (${paths.length} photos)` : ""}`;
  return (
    <>
      <button type="button" onClick={open} disabled={state === "opening"} aria-label={label}
        className={look}>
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
