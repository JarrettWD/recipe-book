import { createContext, useContext, useRef, type TouchEvent } from "react";
import type { BookRecipe, ContentsRow } from "../../lib/types";
import { WeeknightBadges } from "../../components/Weeknight";
import { countryByCode, flagOf } from "../passport/countries";
import { DividerHero } from "./Divider";

/*
 * The Contents at the front of the book, and the same kind of list on the page that opens each chapter or country. Tablets and laptops: as many fixed pages as it needs, laid out by
 * paginate.ts from the pieces here (padding only, no margins, like PageBlocks). Phones: one page that scrolls.
 * Taps: page-flip only leaves <button>s and links alone, so everything inside a row ignores the pointer.
 */

export interface ContentsNav {
  /** The page number shown for an entry of the book */
  pageOf: (index: number) => number;
  goTo: (index: number) => void;
  /** Turn one page on (1) or back (-1). Only where the book doesn't scroll sideways by itself. */
  turn?: (by: 1 | -1) => void;
}
export const ContentsNavContext = createContext<ContentsNav>({ pageOf: () => 0, goTo: () => undefined });

const SWIPE_PX = 40;

/** page-flip never sees a swipe that starts on a button, and these pages are nearly all buttons. */
function useRowSwipe() {
  const { turn } = useContext(ContentsNavContext);
  const from = useRef<{ x: number; y: number } | null>(null);
  if (!turn) return {};
  return {
    onTouchStart: (e: TouchEvent) => {
      from.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    },
    onTouchEnd: (e: TouchEvent) => {
      const s = from.current;
      from.current = null;
      if (!s) return;
      const dx = e.changedTouches[0].clientX - s.x;
      if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(e.changedTouches[0].clientY - s.y)) return;
      e.preventDefault(); // a swipe, not a tap
      turn(dx < 0 ? 1 : -1);
    },
  };
}

/** The top of the list: "Contents", or what opens the chapter or country. Smaller on the pages after the first. */
export function ContentsTitle({ recipe, continued = false }: { recipe: BookRecipe; continued?: boolean }) {
  if (continued) {
    return (
      <p className="truncate pb-1 text-sm font-semibold tracking-[0.14em] text-ink-soft uppercase">{recipe.title}{!recipe.divider && ", continued"}</p>
    );
  }
  return recipe.divider ? <DividerHero recipe={recipe} /> : (
    <h2 className="pb-1 text-center text-[2.25rem] leading-tight font-semibold">Contents</h2>
  );
}

export function ContentsLine({ row, continued = false }: { row: ContentsRow; continued?: boolean }) {
  const { pageOf, goTo } = useContext(ContentsNavContext);
  const swipe = useRowSwipe();
  switch (row.kind) {
    case "group":
      return <p className="pt-5 text-center text-sm font-bold tracking-[0.25em] text-accent uppercase">{row.text}</p>;
    case "section": {
      const inside = (
        <>
          <span aria-hidden className="size-3.5 shrink-0 rounded-full border border-ink/20" style={{ background: row.colour }} />
          <span className="min-w-0 flex-1 break-words">{row.text}{continued && ", continued"}</span>
        </>
      );
      const look = "flex min-h-12 w-full items-center gap-2 py-1 text-left text-xl leading-tight font-semibold";
      const { index } = row;
      return (
        <div className="pt-3">
          <h3 className="border-b-2 border-accent">
            {index == null ? <span className={look}>{inside}</span> : (
              <button type="button" onClick={() => goTo(index)} {...swipe} className={`${look} hover:bg-paper-deep/60 [&_*]:pointer-events-none`}>
                {inside}
                <PageNumber n={pageOf(index)} />
              </button>
            )}
          </h3>
        </div>
      );
    }
    case "empty":
      return <p className="flex min-h-12 items-center text-ink-soft italic">No recipes yet</p>;
    case "recipe": {
      const country = countryByCode(row.country);
      return (
        <button type="button" onClick={() => goTo(row.index)} {...swipe}
          className="flex min-h-12 w-full items-center gap-2 border-b border-dotted border-rule py-1.5 text-left hover:bg-paper-deep/60 [&_*]:pointer-events-none">
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="max-w-full min-w-0 text-lg leading-tight font-semibold break-words">
              {row.title}
              {row.variation && <span className="font-normal text-ink-soft"> ({row.variation})</span>}
            </span>
            {row.favourite && <span role="img" aria-label="Family Favourite">⭐</span>}
            {country && <span role="img" aria-label={`From ${country.name}`}>{flagOf(country.code)}</span>}
            <WeeknightBadges tags={row.tags} size="sm" />
          </span>
          <PageNumber n={pageOf(row.index)} />
        </button>
      );
    }
  }
}

/** Always the same width, so a line's height doesn't depend on its number. `relative` keeps the hidden word inside its page. */
function PageNumber({ n }: { n: number }) {
  return <span className="relative w-12 shrink-0 text-right font-display text-lg font-normal text-accent tabular-nums"><span className="sr-only">page </span>{n}</span>;
}

/** Phones: the whole list on one page, which scrolls. */
export function ContentsPage({ recipe, pageNumber }: { recipe: BookRecipe; pageNumber: number }) {
  return (
    <article className="recipe-page flex min-h-full flex-col bg-paper px-5 pt-6 pb-8 sm:px-8">
      <ContentsTitle recipe={recipe} />
      {recipe.contents!.map((row, i) => <ContentsLine key={i} row={row} />)}
      <p className="mt-auto pt-6 text-center font-display text-sm text-ink-soft">— {pageNumber} —</p>
    </article>
  );
}
