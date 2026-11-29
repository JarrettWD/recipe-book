import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PageFlip } from "page-flip";

export interface FlipBookHandle {
  goTo(page: number): void;
  next(): void;
  prev(): void;
}

interface Props {
  /** Any array whose identity changes when the pages change; its length is the page count. */
  pages: readonly unknown[];
  renderPage: (index: number) => ReactNode;
  pageWidth: number;
  pageHeight: number;
  /** "single" = one page at a time; "spread" = two pages side by side */
  mode: "single" | "spread";
  startPage: number;
  onFlip: (page: number) => void;
}

/**
 * Wraps StPageFlip. page-flip moves and restyles the page elements itself, so React must not own
 * them directly: we create plain <div>s for the pages and render into each one with a portal.
 */
export const FlipBook = forwardRef<FlipBookHandle, Props>(function FlipBook(
  { pages, renderPage, pageWidth, pageHeight, mode, startPage, onFlip },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<PageFlip | null>(null);
  const startRef = useRef(startPage);
  startRef.current = startPage;
  const onFlipRef = useRef(onFlip);
  onFlipRef.current = onFlip;
  const [{ els: pageEls, gen }, setPageEls] = useState<{ els: HTMLDivElement[]; gen: number }>({ els: [], gen: 0 });

  useEffect(() => {
    const host = hostRef.current;
    if (!host || pages.length === 0 || pageWidth < 50 || pageHeight < 50) return;

    const bookEl = document.createElement("div");
    host.appendChild(bookEl);
    const els = pages.map(() => {
      const el = document.createElement("div");
      el.className = "flip-page";
      bookEl.appendChild(el);
      return el;
    });
    setPageEls((prev) => ({ els, gen: prev.gen + 1 }));

    const pf = new PageFlip(bookEl, {
      width: pageWidth,
      height: pageHeight,
      size: "fixed",
      usePortrait: mode === "single",
      showCover: false,
      startPage: Math.min(startRef.current, pages.length - 1),
      flippingTime: 700,
      maxShadowOpacity: 0.35,
      mobileScrollSupport: true,
      disableFlipByClick: true,
      showPageCorners: true,
      swipeDistance: 40,
      autoSize: true,
    });
    pf.loadFromHTML(els);
    pf.on("flip", (e) => onFlipRef.current(e.data as number));
    flipRef.current = pf;

    return () => {
      flipRef.current = null;
      pf.destroy();
      bookEl.remove();
    };
  }, [pages, mode, pageWidth, pageHeight]);

  useImperativeHandle(ref, () => ({
    goTo(page) {
      const pf = flipRef.current;
      if (!pf) return;
      // Animate short hops; jump straight to far-away chapters.
      if (Math.abs(page - pf.getCurrentPageIndex()) <= 2) pf.flip(page);
      else pf.turnToPage(page);
      onFlipRef.current(page);
    },
    next: () => flipRef.current?.flipNext(),
    prev: () => flipRef.current?.flipPrev(),
  }));

  return (
    // Exactly as wide as the book: page-flip sizes its box from this width, so extra width would make it taller.
    <div
      ref={hostRef}
      className="flipbook-host mx-auto max-w-full"
      style={{ width: mode === "spread" ? pageWidth * 2 : pageWidth, height: pageHeight }}
    >
      {pageEls.map((el, i) => (i < pages.length ? createPortal(renderPage(i), el, `${gen}-${i}`) : null))}
    </div>
  );
});
