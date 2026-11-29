import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BookRecipe } from "../../lib/types";
import { FlipBook, type FlipBookHandle } from "./FlipBook";
import { BlockView, INGREDIENT_GRID, IngredientRow, PaperPage } from "./PageBlocks";
import { allBlocks, blockKey, colIngKey, paginate, type BookPage } from "./paginate";

export interface PaginatedBookHandle {
  goToRecipe(recipeIndex: number): void;
}

interface Props {
  recipes: BookRecipe[];
  mode: "single" | "spread";
  startRecipe: number;
  onRecipeChange: (recipeIndex: number) => void;
  /** Allow two ingredient columns (each recipe still keeps whichever layout needs fewer pages). */
  twoColumnIngredients: boolean;
  /** Spread mode: shown in a rail on the right (chapter tabs), with the page-turn buttons beneath. */
  rail?: React.ReactNode;
}

const NAV_BTN =
  "tap grid size-12 shrink-0 place-items-center rounded-full border border-rule bg-paper text-2xl text-ink shadow-sm hover:bg-paper-deep disabled:opacity-30";

/** Works out the page size from the space available. Text is never scaled; pages just get more or fewer. */
function pageSize(w: number, h: number, mode: "single" | "spread") {
  if (mode === "spread") {
    const pageW = Math.floor(Math.min(w / 2, 600));
    return { pageW, pageH: Math.floor(Math.min(h, pageW * 1.5)) };
  }
  const pageW = Math.floor(Math.min(w, 720));
  return { pageW, pageH: Math.floor(Math.min(h, pageW * 1.6)) };
}

/**
 * Tablet / laptop book: measures every block off-screen at the real page size,
 * splits recipes into fixed pages (no scrolling, no shrinking), then hands them to page-flip.
 */
export const PaginatedBook = forwardRef<PaginatedBookHandle, Props>(function PaginatedBook(
  { recipes, mode, startRecipe, onRecipeChange, twoColumnIngredients, rail },
  ref,
) {
  const areaRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const availRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<FlipBookHandle>(null);
  const [area, setArea] = useState<{ w: number; h: number } | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const [pages, setPages] = useState<BookPage[] | null>(null);
  const [page, setPage] = useState(0);
  const recipeRef = useRef(startRecipe);

  // 1. Watch the space the book can use.
  useLayoutEffect(() => {
    const el = areaRef.current!;
    let t: number | undefined;
    const measure = () => setArea({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(measure, 150);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, []);

  // 2. Wait for Fraunces/Inter so text measures at its real size.
  useEffect(() => {
    let live = true;
    void document.fonts.ready.then(() => live && setFontsReady(true));
    return () => {
      live = false;
    };
  }, []);

  const size = useMemo(() => (area ? pageSize(area.w, area.h, mode) : null), [area, mode]);

  // 3. Measure every block, then lay out pages.
  useLayoutEffect(() => {
    if (!size || !fontsReady || !measureRef.current || !availRef.current) return;
    const heights = new Map<string, number>();
    measureRef.current.querySelectorAll<HTMLElement>("[data-k]").forEach((el) => {
      heights.set(el.dataset.k!, el.getBoundingClientRect().height);
    });
    const available = availRef.current.getBoundingClientRect().height - 2; // tiny safety margin
    const laid = paginate(recipes, (k) => heights.get(k) ?? 0, available, mode, twoColumnIngredients ? 2 : 1);
    setPages(laid);
    const first = laid.findIndex((p) => p.recipeIndex === recipeRef.current);
    setPage(Math.max(0, first));
  }, [recipes, size, mode, fontsReady, twoColumnIngredients]);

  const firstPageOf = useCallback(
    (ri: number) => Math.max(0, pages?.findIndex((p) => p.recipeIndex === ri) ?? 0),
    [pages],
  );

  const onFlip = useCallback(
    (p: number) => {
      setPage(p);
      const ri = pages?.[p]?.recipeIndex;
      if (ri != null && ri !== recipeRef.current) {
        recipeRef.current = ri;
        onRecipeChange(ri);
      }
    },
    [pages, onRecipeChange],
  );

  useImperativeHandle(ref, () => ({
    goToRecipe(ri) {
      recipeRef.current = ri;
      flipRef.current?.goTo(firstPageOf(ri));
      onRecipeChange(ri);
    },
  }));

  const renderPage = useCallback(
    (i: number) => {
      const p = pages![i];
      const recipe = recipes[p.recipeIndex];
      const blank = p.blocks.length === 1 && p.blocks[0].kind === "blank";
      return (
        <PaperPage pageNumber={blank ? null : i + 1}>
          {p.blocks.map((b) => (
            <BlockView key={blockKey(p.recipeIndex, b)} block={b} recipe={recipe} />
          ))}
        </PaperPage>
      );
    },
    [pages, recipes],
  );

  const step = mode === "spread" ? 2 : 1;
  const count = pages?.length ?? 0;

  const prevBtn = (
    <button type="button" className={NAV_BTN} aria-label="Previous page" disabled={page === 0}
      onClick={() => flipRef.current?.prev()}>‹</button>
  );
  const nextBtn = (
    <button type="button" className={NAV_BTN} aria-label="Next page" disabled={page + step >= count}
      onClick={() => flipRef.current?.next()}>›</button>
  );

  return (
    <div className="flex min-h-0 flex-1 items-center gap-1.5 px-1.5 py-3 sm:gap-2 sm:px-2">
      {/* Single page: arrows either side. Spread: arrows sit in the right rail to give the pages more width. */}
      {mode === "single" && prevBtn}

      <div ref={areaRef} className="flex h-full min-w-0 flex-1 items-center">
        {pages && size && (
          <FlipBook
            ref={flipRef}
            pages={pages}
            renderPage={renderPage}
            pageWidth={size.pageW}
            pageHeight={size.pageH}
            mode={mode}
            startPage={page}
            onFlip={onFlip}
          />
        )}
      </div>

      {mode === "single" ? (
        nextBtn
      ) : (
        <div className="flex h-full w-40 shrink-0 flex-col justify-center gap-4">
          {rail}
          <div className="flex justify-center gap-3">
            {prevBtn}
            {nextBtn}
          </div>
        </div>
      )}

      {/* Off-screen measuring page: same width, padding and fonts as the real pages */}
      {size && (
        <div aria-hidden className="pointer-events-none invisible fixed top-0 -left-[99999px]" style={{ width: size.pageW }}>
          <div style={{ height: size.pageH }}>
            <PaperPage pageNumber={1} contentRef={availRef} />
          </div>
          <div ref={measureRef} className="paper px-8">
            {recipes.map((r, ri) =>
              allBlocks(r).map((b) => (
                <div key={blockKey(ri, b)} data-k={blockKey(ri, b)} className="flow-root">
                  <BlockView block={b} recipe={r} />
                </div>
              )),
            )}
            {/* Each ingredient again at column width (same grid as the real two-column layout) */}
            {twoColumnIngredients && (
              <div className={`grid ${INGREDIENT_GRID} items-start`}>
                {recipes.flatMap((r, ri) =>
                  r.ingredients.map((_, i) => (
                    <div key={colIngKey(ri, i)} data-k={colIngKey(ri, i)} className="col-start-1 flow-root">
                      <IngredientRow recipe={r} i={i} narrow />
                    </div>
                  )),
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
