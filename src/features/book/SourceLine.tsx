import { useState } from "react";
import type { BookRecipe } from "../../lib/types";
import { credits } from "../../lib/sourceSite";
import { PhotoViewer } from "../../components/PhotoViewer";
import { sourcePhotoLinks } from "../../lib/recipeScans";

/** The links are tall so they're easy to tap; the row takes less room, as they reach into the space below. */
const ROW = "-mb-3 flex flex-wrap items-center gap-x-4";

/**
 * Where a recipe came from, as small print under its method: "From RecipeTin Eats ↗" (just the name when
 * there's no link, and "Video ↗" when it has one too), and "See the original" for one read from photos or a
 * PDF. Photos open in the zoomable viewer, in order; a PDF opens in the phone's or browser's PDF viewer at the
 * recipe's first page. The family's own recipes have no source, so nothing shows. The text ignores pointer
 * events so a tap on a book page lands on the link itself.
 */
export function SourceLine({ recipe }: { recipe: BookRecipe }) {
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [state, setState] = useState<"idle" | "opening" | "failed">("idle");
  const sources = recipe.recipe_sources ?? [];
  const paths = sources
    .filter((s) => s.kind === "photo" && s.storage_path)
    .sort((a, b) => parseInt(a.page_range ?? "0") - parseInt(b.page_range ?? "0"))
    .map((s) => s.storage_path!);
  const pdf = sources.find((s) => s.kind === "pdf" && s.storage_path);
  const plain = "inline-flex min-h-11 max-w-full min-w-0 items-center font-sans text-sm whitespace-nowrap text-ink-soft";
  const look = `${plain} underline decoration-ink-soft/40 underline-offset-4 hover:text-ink`;
  const from = credits(sources).map((c, i) =>
    c.url ? (
      <a key={i} href={c.url} target="_blank" rel="noopener noreferrer" draggable={false} className={look}
        aria-label={i === 0 ? `${recipe.title} is from ${c.name} (opens the original)` : `Watch the video of ${recipe.title}`}>
        <span className="pointer-events-none max-w-64 truncate">{i === 0 ? `From ${c.name}` : "Video"}</span>
        <span className="pointer-events-none">&nbsp;↗</span>
      </a>
    ) : (
      <span key={i} className={plain}><span className="truncate">From {c.name}</span></span>
    ),
  );
  if (!paths.length && !pdf) return from.length ? <div className={ROW}>{from}</div> : null;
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
    <div className={ROW}>
      {from}
      <button type="button" onClick={open} disabled={state === "opening"} aria-label={label}
        className={look}>
        <span className="pointer-events-none">
          {state === "opening" ? "Opening…" : state === "failed" ? "Couldn't open — try again" : "See the original ↗"}
        </span>
      </button>
      {photos && <PhotoViewer photos={photos} title={recipe.title} onClose={() => setPhotos(null)} />}
    </div>
  );
}
