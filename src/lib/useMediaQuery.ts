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

/** phone < 768px, tablet 768–1023px (single page), wide >= 1024px (two-page spread). */
export type Layout = "phone" | "tablet" | "wide";
export function useLayout(): Layout {
  const isTablet = useMediaQuery("(min-width: 768px)");
  const isWide = useMediaQuery("(min-width: 1024px)");
  return isWide ? "wide" : isTablet ? "tablet" : "phone";
}
