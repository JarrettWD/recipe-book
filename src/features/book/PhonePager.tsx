import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { BookRecipe } from "../../lib/types";
import { RecipePage } from "./RecipePage";

export interface PagerHandle {
  goTo(index: number): void;
}

interface Props {
  recipes: BookRecipe[];
  startIndex: number;
  onPageChange: (index: number) => void;
}

/**
 * Phone layout: one page per screen, swipe sideways to turn (native scroll-snap),
 * and each page scrolls vertically on its own.
 */
export const PhonePager = forwardRef<PagerHandle, Props>(function PhonePager(
  { recipes, startIndex, onPageChange },
  ref,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const current = useRef(startIndex);

  useEffect(() => {
    const el = scroller.current!;
    el.scrollTo({ left: startIndex * el.clientWidth, behavior: "instant" as ScrollBehavior });
    // only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = scroller.current!;
    let t: number | undefined;
    const onScroll = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        const i = Math.round(el.scrollLeft / el.clientWidth);
        if (i !== current.current) {
          current.current = i;
          onPageChange(i);
        }
      }, 80);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [onPageChange]);

  useImperativeHandle(ref, () => ({
    goTo(index) {
      const el = scroller.current!;
      current.current = index;
      onPageChange(index);
      el.scrollTo({ left: index * el.clientWidth, behavior: "smooth" });
    },
  }));

  return (
    <div
      ref={scroller}
      className="no-scrollbar flex h-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain"
    >
      {recipes.map((r, i) => (
        <div key={r.id} className="h-full w-full shrink-0 snap-start snap-always overflow-y-auto overscroll-y-contain">
          <RecipePage recipe={r} pageNumber={i + 1} showCookButton={false} />
          {/* room so the last lines aren't hidden behind the sticky cook bar */}
          <div className="h-24" aria-hidden />
        </div>
      ))}
    </div>
  );
});
