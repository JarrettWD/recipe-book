import { useSyncExternalStore } from "react";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
  );
}

/** The two-page spread is only used when each page can be at least this wide. */
export const MIN_SPREAD_PAGE_PX = 480;
/** Width of everything beside the two pages in spread mode: chapter-tab rail (160) + nav/padding (~28). */
export const SPREAD_CHROME_PX = 188;
/** Smallest screen width that fits two 480 px pages: 2 × 480 + 188 = 1148 px. */
export const SPREAD_MIN_SCREEN_PX = 2 * MIN_SPREAD_PAGE_PX + SPREAD_CHROME_PX;

/** Screens shorter than this always get the phone layout: a fixed book page wouldn't fit (e.g. a phone held sideways). */
export const MIN_BOOK_HEIGHT_PX = 600;

/**
 * phone: narrower than 768px OR shorter than 600px (scrolling pages, swipe between recipes)
 * tablet: 768px wide up to the spread width (one large page at a time)
 * wide: >= SPREAD_MIN_SCREEN_PX (two-page spread, every page at least 480px wide)
 */
export type Layout = "phone" | "tablet" | "wide";
export function useLayout(): Layout {
  const isTablet = useMediaQuery("(min-width: 768px)");
  const isWide = useMediaQuery(`(min-width: ${SPREAD_MIN_SCREEN_PX}px)`);
  // "not at least 600px" rather than "max 599px": real screens can be fractional (e.g. 599.2px tall).
  const isShort = !useMediaQuery(`(min-height: ${MIN_BOOK_HEIGHT_PX}px)`);
  if (isShort) return "phone";
  return isWide ? "wide" : isTablet ? "tablet" : "phone";
}

/** True on screens shorter than 600px (same rule as the `short:` CSS variant). */
export function useShortScreen(): boolean {
  return !useMediaQuery(`(min-height: ${MIN_BOOK_HEIGHT_PX}px)`);
}

/** Ingredients may use two columns from 1024px wide (each recipe still keeps whichever layout is shorter). */
export function useTwoColumnIngredients(): boolean {
  return useMediaQuery("(min-width: 1024px)");
}
