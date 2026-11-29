import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PageFlip } from "page-flip";
import type { BookRecipe } from "../../lib/types";
import { RecipePage } from "./RecipePage";

export interface FlipBookHandle {
  goTo(index: number): void;
  next(): void;
  prev(): void;
}

interface Props {
  recipes: BookRecipe[];
  /** "single" = one large page (tablet portrait); "spread" = two pages side by side */
  mode: "single" | "spread";
  startIndex: number;
  onPageChange: (index: number) => void;
}

/**
 * Wraps StPageFlip. page-flip moves and restyles the page elements itself, so React must not own
 * them directly: we create plain <div>s for the pages and render each recipe into its div with a portal.
 */
export const FlipBook = forwardRef<FlipBookHandle, Props>(function FlipBook(
  { recipes, mode, startIndex, onPageChange },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<PageFlip | null>(null);
  const indexRef = useRef(startIndex);
  const onChangeRef = useRef(onPageChange);
  onChangeRef.current = onPageChange;

  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [pageEls, setPageEls] = useState<HTMLDivElement[]>([]);

  // Track the space available to the book.
  useLayoutEffect(() => {
    const host = hostRef.current!;
    let t: number | undefined;
    const measure = () => setSize({ w: host.clientWidth, h: host.clientHeight });
    measure();
    const ro = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(measure, 150);
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, []);

  // (Re)build the book whenever the recipes, layout mode or available size changes.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !size || size.w < 50 || size.h < 50 || recipes.length === 0) return;

    const pageW = mode === "spread" ? Math.floor(Math.min(size.w / 2, 640)) : Math.floor(Math.min(size.w, 760));
    const pageH = Math.floor(size.h);

    const bookEl = document.createElement("div");
    host.appendChild(bookEl);
    const els = recipes.map(() => {
      const el = document.createElement("div");
      el.className = "flip-page";
      bookEl.appendChild(el);
      return el;
    });
    setPageEls(els);

    const pf = new PageFlip(bookEl, {
      width: pageW,
      height: pageH,
      size: "fixed",
      usePortrait: mode === "single",
      showCover: false,
      startPage: Math.min(indexRef.current, recipes.length - 1),
      flippingTime: 700,
      maxShadowOpacity: 0.35,
      mobileScrollSupport: true,
      disableFlipByClick: true,
      showPageCorners: true,
      swipeDistance: 40,
      autoSize: true,
    });
    pf.loadFromHTML(els);
    pf.on("flip", (e) => {
      indexRef.current = e.data as number;
      onChangeRef.current(e.data as number);
    });
    flipRef.current = pf;

    return () => {
      flipRef.current = null;
      pf.destroy();
      bookEl.remove();
    };
  }, [recipes, mode, size]);

  useImperativeHandle(ref, () => ({
    goTo(index) {
      const pf = flipRef.current;
      if (!pf) return;
      // Animate short hops; jump straight to far-away chapters.
      if (Math.abs(index - pf.getCurrentPageIndex()) <= 2) pf.flip(index);
      else pf.turnToPage(index);
      indexRef.current = index;
      onChangeRef.current(index);
    },
    next: () => flipRef.current?.flipNext(),
    prev: () => flipRef.current?.flipPrev(),
  }));

  return (
    <div ref={hostRef} className="flipbook-host relative h-full w-full">
      {pageEls.map((el, i) =>
        recipes[i]
          ? createPortal(
              <div className="flip-page-inner h-full overflow-y-auto overscroll-contain rounded-sm bg-paper shadow-[0_2px_18px_rgba(42,33,28,0.18)]">
                <RecipePage recipe={recipes[i]} pageNumber={i + 1} showCookButton wideIngredients={mode === "single"} />
              </div>,
              el,
              recipes[i].id,
            )
          : null,
      )}
    </div>
  );
});
