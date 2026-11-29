import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { useLayout } from "../../lib/useMediaQuery";
import type { BookRecipe, Chapter } from "../../lib/types";
import { ChapterChips, ChapterEdgeTabs } from "./ChapterTabs";
import { FlipBook, type FlipBookHandle } from "./FlipBook";
import { PhonePager, type PagerHandle } from "./PhonePager";

export function Component() {
  const { recipeId } = useParams();
  const navigate = useNavigate();
  const layout = useLayout();
  const [recipes, setRecipes] = useState<BookRecipe[] | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const flipRef = useRef<FlipBookHandle>(null);
  const pagerRef = useRef<PagerHandle>(null);

  useEffect(() => {
    (async () => {
      const [ch, rc] = await Promise.all([
        supabase.from("chapters").select("id, name, colour, sort_order").order("sort_order"),
        supabase
          .from("recipes")
          .select("*, chapters(id, name, colour, sort_order), family_notes(id, body, created_at)")
          .is("parent_recipe_id", null),
      ]);
      if (ch.error || rc.error) {
        setError((ch.error ?? rc.error)!.message);
        return;
      }
      const sorted = ((rc.data ?? []) as BookRecipe[]).sort(
        (a, b) =>
          (a.chapters?.sort_order ?? 999) - (b.chapters?.sort_order ?? 999) || a.title.localeCompare(b.title),
      );
      setChapters((ch.data ?? []) as Chapter[]);
      setRecipes(sorted);
      if (recipeId) {
        const i = sorted.findIndex((r) => r.id === recipeId);
        if (i >= 0) setIndex(i);
      }
    })();
    // load once; recipeId only seeds the starting page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const firstPage = useMemo(() => {
    const m = new Map<string, number>();
    recipes?.forEach((r, i) => {
      if (r.chapter_id && !m.has(r.chapter_id)) m.set(r.chapter_id, i);
    });
    return m;
  }, [recipes]);

  const onPageChange = useCallback(
    (i: number) => {
      setIndex(i);
      const r = recipes?.[i];
      if (r) navigate(`/book/${r.id}`, { replace: true });
    },
    [recipes, navigate],
  );

  const goTo = (i: number) => {
    if (layout === "phone") pagerRef.current?.goTo(i);
    else flipRef.current?.goTo(i);
  };

  if (error) return <p role="alert" className="p-6 text-accent">Couldn't load the book: {error}</p>;
  if (!recipes) return <p className="p-6 text-ink-soft">Opening the book…</p>;
  if (recipes.length === 0) {
    return (
      <div className="mx-auto max-w-md px-6 py-16 text-center">
        <h2 className="text-3xl font-semibold">The book is empty</h2>
        <p className="mt-2 text-ink-soft">Import your first recipe and it will appear here as a page.</p>
        <Link to="/import" className="btn-primary mt-6">Import a recipe</Link>
      </div>
    );
  }

  const current = recipes[Math.min(index, recipes.length - 1)];
  const activeChapterId = current?.chapter_id ?? null;
  const tabProps = { chapters, firstPage, activeChapterId, onSelect: goTo };

  if (layout === "phone") {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col">
        <ChapterChips {...tabProps} />
        <div className="relative min-h-0 flex-1">
          <PhonePager ref={pagerRef} recipes={recipes} startIndex={index} onPageChange={onPageChange} />
        </div>
        <div className="sticky bottom-0 z-20 flex items-center gap-3 border-t border-rule bg-paper/95 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur">
          <Link to={`/cook/${current.id}`} className="btn-cook flex-1">
            Start cooking
          </Link>
          <span className="shrink-0 text-sm text-ink-soft" aria-live="polite">
            {index + 1} / {recipes.length}
          </span>
        </div>
      </div>
    );
  }

  const step = layout === "wide" ? 2 : 1;
  const navBtn =
    "tap grid size-12 shrink-0 place-items-center rounded-full border border-rule bg-paper text-2xl text-ink shadow-sm hover:bg-paper-deep disabled:opacity-30";

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {layout === "tablet" && <ChapterChips {...tabProps} />}
      <div className="flex min-h-0 flex-1 items-stretch gap-2 px-2 py-4 sm:px-4">
        <div className="flex items-center">
          <button type="button" className={navBtn} aria-label="Previous page" disabled={index === 0}
            onClick={() => flipRef.current?.prev()}>‹</button>
        </div>
        <div className="min-w-0 flex-1">
          <FlipBook
            ref={flipRef}
            recipes={recipes}
            mode={layout === "wide" ? "spread" : "single"}
            startIndex={index}
            onPageChange={onPageChange}
          />
        </div>
        <div className="flex items-center">
          <button type="button" className={navBtn} aria-label="Next page"
            disabled={index + step >= recipes.length} onClick={() => flipRef.current?.next()}>›</button>
        </div>
        {layout === "wide" && <ChapterEdgeTabs {...tabProps} />}
      </div>
    </div>
  );
}
