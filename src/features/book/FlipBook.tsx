import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PageFlip } from "page-flip";

export interface FlipBookHandle {
  goTo(page: number): void;
  next(): void;
  prev(): void;
}

/**
 * Everything page-flip is built from. The parent creates a new object ONLY when the pages,
 * page size or mode really change — never when the reader turns a page — so the page-flip
 * instance is created once per layout and turning pages can't reset it.
 */
export interface BookSpec {
  pageCount: number;
  pageWidth: number;
  pageHeight: number;
  /** "single" = one page at a time; "spread" = two pages side by side */
  mode: "single" | "spread";
  /** Page to open at when this layout is built (read once, at build time). */
  startPage: number;
}

interface Props {
  book: BookSpec;
  renderPage: (index: number) => ReactNode;
  onFlip: (page: number) => void;
}

/**
 * Wraps StPageFlip. page-flip moves and restyles the page elements itself, so React must not own
 * them directly: we create plain <div>s for the pages and render into each one with a portal.
 */
export const FlipBook = forwardRef<FlipBookHandle, Props>(function FlipBook({ book, renderPage, onFlip }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<PageFlip | null>(null);
  const onFlipRef = useRef(onFlip);
  onFlipRef.current = onFlip;
  const [{ els: pageEls, gen }, setPageEls] = useState<{ els: HTMLDivElement[]; gen: number }>({ els: [], gen: 0 });

  // Build page-flip for this layout. Runs again only when `book` is a new object.
  useEffect(() => {
    const host = hostRef.current;
    const { pageCount, pageWidth, pageHeight, mode, startPage } = book;
    if (!host || pageCount === 0 || pageWidth < 50 || pageHeight < 50) return;

    const bookEl = document.createElement("div");
    host.appendChild(bookEl);
    const els = Array.from({ length: pageCount }, () => {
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
      startPage: Math.max(0, Math.min(startPage, pageCount - 1)),
      flippingTime: 700,
      maxShadowOpacity: 0.35,
      // Book pages never scroll on tablet/laptop, so page-flip owns every touch on the book
      // (it calls preventDefault and the browser can't take the gesture over as a scroll).
      mobileScrollSupport: false,
      useMouseEvents: true,
      swipeDistance: 30,
      disableFlipByClick: true,
      showPageCorners: true,
      autoSize: true,
    });
    pf.loadFromHTML(els);

    // page-flip bug workaround: in single-page (portrait) mode its own "turn back" aims at a point near
    // the middle of the book, which `disableFlipByClick` then rejects — so swipe-back and ‹ did nothing.
    // Let page-flip's turn commands (used by swipes, the arrows and chapter jumps) through; plain taps
    // away from the corners are still ignored.
    const allowTurn = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
      const settings = pf.getSettings();
      const was = settings.disableFlipByClick;
      settings.disableFlipByClick = false;
      try {
        fn(...a);
      } finally {
        settings.disableFlipByClick = was;
      }
    };
    pf.flipNext = allowTurn(pf.flipNext.bind(pf));
    pf.flipPrev = allowTurn(pf.flipPrev.bind(pf));
    pf.flip = allowTurn(pf.flip.bind(pf));

    pf.on("flip", (e) => onFlipRef.current(e.data as number));
    flipRef.current = pf;

    // Also runs on React StrictMode's dev-only double mount, so the first instance is fully removed.
    return () => {
      flipRef.current = null;
      pf.destroy();
      bookEl.remove();
    };
  }, [book]);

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
    // touch-none: the browser must not pan, zoom or scroll when a finger is on the book.
    <div
      ref={hostRef}
      className="flipbook-host mx-auto max-w-full touch-none select-none"
      style={{ width: book.mode === "spread" ? book.pageWidth * 2 : book.pageWidth, height: book.pageHeight }}
    >
      {pageEls.map((el, i) => (i < book.pageCount ? createPortal(renderPage(i), el, `${gen}-${i}`) : null))}
    </div>
  );
});
