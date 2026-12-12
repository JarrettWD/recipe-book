import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { BookRecipe } from "../../lib/types";
import { RecipePage } from "./RecipePage";

export interface PagerHandle {
  goTo(index: number): void;
}

interface Props {
  recipes: BookRecipe[];
  startIndex: number;
  onPageChange: (index: number) => void;
  /**
   * Short screens (under 600px tall): pages don't scroll on their own; the whole page scrolls
   * (so the header and chapter chips scroll away), and the pager takes the current recipe's height.
   */
  short?: boolean;
}

/**
 * Phone layout: one page per screen, swipe sideways to turn (native scroll-snap).
 * Tall screens: each page scrolls vertically on its own. Short screens: see `short`.
 */
export const PhonePager = forwardRef<PagerHandle, Props>(function PhonePager(
  { recipes, startIndex, onPageChange, short = false },
  ref,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const current = useRef(startIndex);

  // Short screens: make the pager exactly as tall as the recipe being shown, so a short recipe
  // doesn't leave a long empty scroll below it.
  const syncHeight = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    if (!short) {
      el.style.height = "";
      return;
    }
    const page = el.children[current.current] as HTMLElement | undefined;
    if (page) el.style.height = `${page.offsetHeight}px`;
  }, [short]);

  // Short screens: after turning to another recipe, bring its top back into view.
  const showTopOfPage = useCallback(() => {
    const el = scroller.current;
    if (!short || !el) return;
    const top = el.getBoundingClientRect().top;
    if (top < 0) window.scrollTo({ top: window.scrollY + top, behavior: "smooth" });
  }, [short]);

  useEffect(() => {
    const el = scroller.current!;
    el.scrollTo({ left: startIndex * el.clientWidth, behavior: "instant" as ScrollBehavior });
    // only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    syncHeight();
    if (!short) return;
    const el = scroller.current!;
    const ro = new ResizeObserver(syncHeight);
    Array.from(el.children).forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [short, recipes, syncHeight]);

  useEffect(() => {
    const el = scroller.current!;
    let t: number | undefined;
    const onScroll = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        const i = Math.round(el.scrollLeft / el.clientWidth);
        if (i !== current.current) {
          current.current = i;
          syncHeight();
          showTopOfPage();
          onPageChange(i);
        }
      }, 80);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [onPageChange, syncHeight, showTopOfPage]);

  useImperativeHandle(ref, () => ({
    goTo(index) {
      const el = scroller.current!;
      current.current = index;
      syncHeight();
      showTopOfPage();
      onPageChange(index);
      el.scrollTo({ left: index * el.clientWidth, behavior: "smooth" });
    },
  }));

  return (
    <div
      ref={scroller}
      className="no-scrollbar flex h-full snap-x snap-mandatory items-start overflow-x-auto overflow-y-hidden overscroll-x-contain short:h-auto"
    >
      {recipes.map((r, i) => (
        <div
          key={r.favouriteCopy?.key ?? r.id}
          className="h-full w-full shrink-0 snap-start snap-always overflow-y-auto overscroll-y-contain short:h-auto short:overflow-visible"
        >
          <RecipePage recipe={r} pageNumber={i + 1} showCookButton={false} />
          {/* room so the last lines aren't hidden behind the cook bar / flame button */}
          <div className="h-24 short:h-20" aria-hidden />
        </div>
      ))}
    </div>
  );
});
