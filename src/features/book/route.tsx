import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { useLayout, useShortScreen, useTwoColumnIngredients } from "../../lib/useMediaQuery";
import type { BookRecipe, Chapter } from "../../lib/types";
import { ChapterChips, ChapterEdgeTabs } from "./ChapterTabs";
import { PaginatedBook, type PaginatedBookHandle } from "./PaginatedBook";
import { PhonePager, type PagerHandle } from "./PhonePager";
import { familyAverage, RatingsProvider, useRatings } from "../ratings/RatingsProvider";
import { FAVOURITES_MIN_AVERAGE, favouritesChapter } from "../../lib/chapters";
import { photoLinks } from "../../lib/photos";
import { PhotoChange } from "./RecipePhoto";
import { AskMooseButton } from "../moose/AskMoose";
import { LeftoversButton } from "../moose/Leftovers";
import type { FamilyNote } from "../../lib/types";

export function Component() {
  return (
    <RatingsProvider>
      <Book />
    </RatingsProvider>
  );
}

/** Book order: by chapter, then title; recipes with no chapter go last. */
const bookOrder = (a: BookRecipe, b: BookRecipe) =>
  (a.chapters?.sort_order ?? 999) - (b.chapters?.sort_order ?? 999) || a.title.localeCompare(b.title);

function Book() {
  const { recipeId } = useParams();
  const { status: ratingsStatus, members, ratingsFor } = useRatings();
  const navigate = useNavigate();
  const layout = useLayout();
  const twoColumns = useTwoColumnIngredients();
  const short = useShortScreen();
  const [own, setOwn] = useState<BookRecipe[] | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [error, setError] = useState<string | null>(null);
  // null until the reader turns a page: until then the page comes from the address (/book/:recipeId).
  const [turnedTo, setTurnedTo] = useState<number | null>(null);
  const [startId] = useState(recipeId);
  const bookRef = useRef<PaginatedBookHandle>(null);
  const pagerRef = useRef<PagerHandle>(null);

  useEffect(() => {
    (async () => {
      const [ch, rc] = await Promise.all([
        // "*" so the page still works before the `auto` column exists
        supabase.from("chapters").select("*").order("sort_order"),
        supabase
          .from("recipes")
          .select("*, chapters(*), family_notes(id, body, created_at), recipe_sources(kind, url, storage_path, page_range)")
          .is("parent_recipe_id", null)
          .is("dungeon_at", null), // Dungeon recipes stay out of the book (and Family Favourites)
      ]);
      if (ch.error || rc.error) {
        setError((ch.error ?? rc.error)!.message);
        return;
      }
      setChapters((ch.data ?? []) as Chapter[]);
      const list = (rc.data ?? []) as BookRecipe[];
      // Photos are private, so each needs a signed link (saved ones are reused, so they stay cached).
      const paths = list.map((r) => r.hero_image_path).filter((p): p is string => !!p);
      const links = paths.length ? await photoLinks(paths) : {};
      setOwn(list.map((r) => (r.hero_image_path ? { ...r, heroUrl: links[r.hero_image_path] } : r)).sort(bookOrder));
    })();
  }, []);

  // A photo added from a page: update that recipe (its Family Favourites copy follows).
  const photoChanged = useCallback(
    (id: string, photo: { hero_image_path: string; hero_image_at: string; heroUrl: string }) =>
      setOwn((list) => list?.map((r) => (r.id === id ? { ...r, ...photo } : r)) ?? null),
    [],
  );

  // An answer from Moose saved as a family note: show it on that recipe's page.
  const noteSaved = useCallback(
    (id: string, note: FamilyNote) =>
      setOwn((list) => list?.map((r) => (r.id === id ? { ...r, family_notes: [...(r.family_notes ?? []), note] } : r)) ?? null),
    [],
  );

  // Family Favourites fills itself: every recipe the family rates 4★ or more on average gets a second
  // copy there, and stays in its own chapter too. The key only changes when the set of favourites
  // does, so tapping stars doesn't re-lay-out the book unless a recipe joins or leaves.
  const fav = favouritesChapter(chapters);
  const favKey =
    own && fav
      ? own
          .filter((r) => (familyAverage(ratingsFor(r.id), members)?.avg ?? 0) >= FAVOURITES_MIN_AVERAGE)
          .map((r) => r.id)
          .join(",")
      : "";
  const recipes = useMemo(() => {
    if (!own) return null;
    if (!fav || !favKey) return own;
    const ids = new Set(favKey.split(","));
    const copies: BookRecipe[] = own
      .filter((r) => ids.has(r.id))
      .map((r) => ({ ...r, chapter_id: fav.id, chapters: fav, favouriteCopy: { key: `fav-${r.id}`, homeChapter: r.chapters } }));
    return [...own, ...copies].sort(bookOrder);
  }, [own, fav, favKey]);

  const index =
    turnedTo ?? Math.max(0, recipes?.findIndex((r) => r.id === startId && !r.favouriteCopy) ?? 0);
  const setIndex = setTurnedTo;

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
    else bookRef.current?.goToRecipe(i);
  };

  // A search result opened while the book is already showing: turn to that recipe. (When the book
  // opens fresh, the address already says where to start.)
  const location = useLocation();
  const jump = (location.state as { jump?: number } | null)?.jump;
  const goToRef = useRef(goTo);
  goToRef.current = goTo;
  useEffect(() => {
    if (!jump || !recipes) return;
    const i = recipes.findIndex((r) => r.id === recipeId && !r.favouriteCopy);
    if (i >= 0 && i !== index) goToRef.current(i);
    // Only when a new jump arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump]);

  if (error) return <p role="alert" className="p-6 text-accent">Couldn't load the book: {error}</p>;
  // Wait for the family too: the tablet/laptop pages are measured once, ratings card included.
  if (!recipes || ratingsStatus === "loading") return <p className="p-6 text-ink-soft">Opening the book…</p>;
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

  // An arrow function made after the checks above, so TypeScript knows `recipes` is loaded here.
  const view = () => {
  if (layout === "phone") {
    return (
      // Short screens: nothing here has a fixed height — the page scrolls and the chips scroll away.
      <div className="flex h-full min-h-0 flex-1 flex-col short:h-auto short:flex-none">
        <ChapterChips {...tabProps} />
        <div className="relative min-h-0 flex-1 short:flex-none">
          <PhonePager ref={pagerRef} recipes={recipes} startIndex={index} onPageChange={onPageChange} short={short} />
        </div>
        {/* Short screens: a small floating flame button instead of the full-width bar */}
        <div className="fixed right-[max(0.75rem,env(safe-area-inset-right))] bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 hidden items-center gap-2 short:flex">
          <span className="rounded-full bg-paper/90 px-2 py-0.5 text-xs text-ink-soft shadow-sm" aria-live="polite">
            {index + 1} / {recipes.length}
          </span>
          <LeftoversButton key={`l-${current.id}`} recipeId={current.id} recipeTitle={current.title} variant="fab" onNoteSaved={noteSaved} />
          <AskMooseButton key={current.id} recipeId={current.id} recipeTitle={current.title} variant="fab" onNoteSaved={noteSaved} />
          <Link
            to={`/cook/${current.id}`}
            aria-label="Start cooking"
            title="Start cooking"
            className="grid size-14 place-items-center rounded-full bg-cook text-paper shadow-lg hover:bg-[#a9512f]"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="size-7" fill="currentColor">
              <path d="M12.3 2.1c.5 2.6-.6 4.3-1.9 5.9-1.4 1.7-2.9 3.4-2.9 6.1a5.5 5.5 0 0 0 11 0c0-2.2-1-4.2-2.5-5.7.1 1.4-.3 2.7-1.3 3.4.3-2.8-.6-6.6-2.4-9.7Zm-.4 18a2.6 2.6 0 0 1-2.6-2.6c0-1.6 1.1-2.4 2-3.5.3 1 1 1.6 1.7 2 .8.5 1.5 1 1.5 1.9a2.6 2.6 0 0 1-2.6 2.2Z" />
            </svg>
          </Link>
        </div>
        <div className="sticky bottom-0 z-20 flex items-center gap-3 border-t border-rule bg-paper/95 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur short:hidden">
          <AskMooseButton key={current.id} recipeId={current.id} recipeTitle={current.title} variant="bar" onNoteSaved={noteSaved} />
          <LeftoversButton key={`l-${current.id}`} recipeId={current.id} recipeTitle={current.title} variant="bar" onNoteSaved={noteSaved} />
          <Link to={`/cook/${current.id}`} className="btn-cook flex-1">
            Start cooking
          </Link>
          <span className="shrink-0 text-sm text-ink-soft" aria-live={short ? "off" : "polite"}>
            {index + 1} / {recipes.length}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-[#ECE2CE]">
      {layout === "tablet" && <ChapterChips {...tabProps} />}
      <div className="flex min-h-0 flex-1">
        <PaginatedBook
          ref={bookRef}
          recipes={recipes}
          mode={layout === "wide" ? "spread" : "single"}
          startRecipe={index}
          onRecipeChange={onPageChange}
          twoColumnIngredients={twoColumns}
          rail={layout === "wide" ? <ChapterEdgeTabs {...tabProps} /> : undefined}
        />
      </div>
      {current && <AskMooseButton key={current.id} recipeId={current.id} recipeTitle={current.title} variant="float" onNoteSaved={noteSaved} />}
      {current && <LeftoversButton key={`l-${current.id}`} recipeId={current.id} recipeTitle={current.title} variant="float" onNoteSaved={noteSaved} />}
    </div>
  );
  };

  return <PhotoChange.Provider value={photoChanged}>{view()}</PhotoChange.Provider>;
}
