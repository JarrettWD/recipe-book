import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { useLayout, useShortScreen, useTwoColumnIngredients } from "../../lib/useMediaQuery";
import type { BookRecipe, Chapter } from "../../lib/types";
import { ArrangeToggle, ChapterChips, ChapterEdgeTabs, type Arrangement, type Section } from "./ChapterTabs";
import { CONTINENTS, countryByCode, flagOf } from "../passport/countries";
import { CONTENTS_ID, contentsRows, sectionRows } from "./contentsRows";
import { PaginatedBook, type PaginatedBookHandle } from "./PaginatedBook";
import { PhonePager, type PagerHandle } from "./PhonePager";
import { familyAverage, RatingsProvider, useRatings } from "../ratings/RatingsProvider";
import { FAVOURITES_MIN_AVERAGE, favouritesChapter } from "../../lib/chapters";
import { photoLinks } from "../../lib/photos";
import { PairingsProvider, usePairRows } from "../pairings/PairingsProvider";
import { PhotoChange } from "./RecipePhoto";
import { AskMooseButton } from "../moose/AskMoose";
import { LeftoversButton } from "../moose/Leftovers";
import type { FamilyNote } from "../../lib/types";
import { keepScaleOnlyFor } from "../measure/store";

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

// ───────────── Cuisine view ─────────────
const ARRANGE_KEY = "book-arrangement";
const savedArrangement = (): Arrangement => {
  try {
    return localStorage.getItem(ARRANGE_KEY) === "cuisine" ? "cuisine" : "chapters";
  } catch {
    return "chapters";
  }
};
const CONTINENT_COLOURS: Record<string, string> = {
  Africa: "#E8A33D", Asia: "#C2185B", Europe: "#1E6FA8", "North America": "#2F7D5B", Oceania: "#0B7285", "South America": "#7B3FC4",
};
const AROUND = "#C9B48D";

/** A page of the book that isn't a recipe. */
function extraPage(id: string, title: string): BookRecipe {
  return {
    id, household_id: "", chapter_id: null, title, description: null, servings: null, prep_min: null,
    cook_min: null, total_min: null, ingredients: [], steps: [], notes: null, tags: [], created_at: "", chapters: null,
    family_notes: [],
  };
}
/** The page that opens a chapter or country, as an entry in the book's list. */
const divider = (key: string, title: string, opens: NonNullable<BookRecipe["divider"]>): BookRecipe => ({ ...extraPage(`divider-${key}`, title), divider: opens });

type Arranged = { list: BookRecipe[]; sections: Section[]; sectionOf: string[] };
/** Puts the Contents at the front of the book, so everything else moves along by one, and fills in each opener's list. */
function withContents({ list, sections, sectionOf }: Arranged, favourites: Set<string>): Arranged {
  const entries = { list, sectionOf, favourites, offset: 1 };
  const filled = list.map((r, i): BookRecipe => {
    if (!r.divider) return r;
    const colour = sections.find((s) => s.id === sectionOf[i])?.colour ?? AROUND;
    const heading = r.divider.colour ? "In this chapter" : "In this section";
    return { ...r, contents: [{ kind: "section", text: heading, colour, index: undefined }, ...sectionRows(sectionOf[i], entries)] };
  });
  return {
    list: [{ ...extraPage(CONTENTS_ID, "Contents"), contents: contentsRows(sections, entries) }, ...filled],
    sections: sections.map((s) => ({ ...s, page: s.page == null ? undefined : s.page + 1 })),
    sectionOf: [CONTENTS_ID, ...sectionOf],
  };
}

/** Chapters view: each chapter's opener page, then its recipes (A to Z). Recipes with no chapter go last. */
function byChapter(all: BookRecipe[], chapters: Chapter[]): Arranged {
  const list: BookRecipe[] = [];
  const sectionOf: string[] = [];
  const sections = chapters.map((c): Section => {
    const page = list.length;
    list.push(divider(c.id, c.name, { colour: c.colour, country: null, continent: null }), ...all.filter((r) => r.chapter_id === c.id));
    while (sectionOf.length < list.length) sectionOf.push(c.id);
    return { id: c.id, label: c.name, colour: c.colour, page };
  });
  const known = new Set(chapters.map((c) => c.id));
  const loose = all.filter((r) => !known.has(r.chapter_id ?? ""));
  return { list: [...list, ...loose], sections, sectionOf: [...sectionOf, ...loose.map(() => "")] };
}

/**
 * Cuisine view: Family Favourites first (as in the Chapters view), then each continent and its countries
 * (A to Z), each country opening with its divider page, and "Around the world" (no origin yet) last.
 */
function byCuisine(own: BookRecipe[], favourites: BookRecipe[], fav: Chapter | undefined) {
  const list: BookRecipe[] = [];
  const sections: Section[] = [];
  const sectionOf: string[] = [];
  const add = (r: BookRecipe, section: string) => {
    list.push(r);
    sectionOf.push(section);
  };
  if (fav && favourites.length) {
    sections.push({ id: fav.id, label: fav.name, colour: fav.colour, page: 0 });
    favourites.forEach((r) => add(r, fav.id));
  }
  const byTitle = (a: BookRecipe, b: BookRecipe) => a.title.localeCompare(b.title);
  for (const continent of CONTINENTS) {
    const countries = new Map<string, BookRecipe[]>();
    for (const r of own) {
      const c = countryByCode(r.origin_country);
      if (c?.continent === continent) countries.set(c.code, [...(countries.get(c.code) ?? []), r]);
    }
    const sorted = [...countries.entries()].sort(([a], [b]) => countryByCode(a)!.name.localeCompare(countryByCode(b)!.name));
    for (const [code, rs] of sorted) {
      const c = countryByCode(code)!;
      rs.sort(byTitle);
      sections.push({ id: `c-${code}`, label: `${flagOf(code)} ${c.name}`, colour: CONTINENT_COLOURS[continent], group: continent, page: list.length });
      add(divider(code, c.name, { country: code, continent }), `c-${code}`);
      rs.forEach((r) => add(r, `c-${code}`));
    }
  }
  const unknown = own.filter((r) => !countryByCode(r.origin_country)).sort(byTitle);
  if (unknown.length) {
    sections.push({ id: "c-around", label: "🌍 Around the world", colour: AROUND, group: "Everywhere else", page: list.length });
    add(divider("around", "Around the world", { country: null, continent: null }), "c-around");
    unknown.forEach((r) => add(r, "c-around"));
  }
  return { list, sections, sectionOf };
}

function Book() {
  const { recipeId } = useParams();
  const { status: ratingsStatus, members, ratingsFor, tastesStatus } = useRatings();
  const navigate = useNavigate();
  const layout = useLayout();
  const twoColumns = useTwoColumnIngredients();
  const short = useShortScreen();
  const [own, setOwn] = useState<BookRecipe[] | null>(null);
  const pairs = usePairRows();
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [error, setError] = useState<string | null>(null);
  // null until the reader turns a page: until then the page comes from the address (/book/:recipeId).
  const [turnedTo, setTurnedTo] = useState<number | null>(null);
  // The recipe to open at: from the address, or the one being read when the arrangement changes.
  const [startId, setReopenAt] = useState<string | null | undefined>(recipeId);
  const bookRef = useRef<PaginatedBookHandle>(null);
  const pagerRef = useRef<PagerHandle>(null);
  // Chapters or Cuisine: remembered on this device. Recipes keep their chapter either way.
  const [arrangement, setArrangement] = useState<Arrangement>(savedArrangement);

  useEffect(() => {
    (async () => {
      const [ch, rc] = await Promise.all([
        // "*" so the page still works before the `auto` column exists
        supabase.from("chapters").select("*").order("sort_order"),
        supabase
          .from("recipes")
          .select("*, chapters(*), family_notes(id, body, created_at), recipe_sources(kind, url, storage_path, page_range, source_name:raw_extraction->>source_name)")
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
  const arranged = useMemo(() => {
    if (!own) return null;
    const ids = new Set(fav && favKey ? favKey.split(",") : []);
    const copies: BookRecipe[] = fav
      ? own
          .filter((r) => ids.has(r.id))
          .map((r) => ({ ...r, chapter_id: fav.id, chapters: fav, favouriteCopy: { key: `fav-${r.id}`, homeChapter: r.chapters } }))
          .sort((a, b) => a.title.localeCompare(b.title))
      : [];
    if (arrangement === "cuisine") return withContents(byCuisine(own, copies, fav), ids);
    const list = [...own, ...copies].sort(bookOrder);
    return withContents(byChapter(list, chapters), ids);
  }, [own, fav, favKey, arrangement, chapters]);
  const recipes = arranged?.list ?? null;

  const index =
    turnedTo ?? Math.max(0, recipes?.findIndex((r) => r.id === startId && !r.favouriteCopy) ?? 0);
  const setIndex = setTurnedTo;

  const onPageChange = useCallback(
    (i: number) => {
      setIndex(i);
      const r = recipes?.[i];
      // A divider page isn't a recipe: the address keeps the last recipe. (The Contents has its own: /book/contents.)
      if (r && !r.divider) navigate(`/book/${r.id}`, { replace: true });
    },
    [recipes, navigate],
  );

  const goTo = (i: number) => {
    if (layout === "phone") pagerRef.current?.goTo(i);
    else bookRef.current?.goToRecipe(i);
  };

  // A search result opened while the book is already showing: turn to that recipe. (When the book
  // opens fresh, the address already says where to start.)
  // Opening a different recipe puts any scaled recipe back to its own servings.
  const currentId = recipes?.[Math.min(index, recipes.length - 1)]?.id;
  useEffect(() => {
    if (currentId && currentId !== CONTENTS_ID && !currentId.startsWith("divider-")) keepScaleOnlyFor(currentId);
  }, [currentId]);

  const location = useLocation();
  const jump = (location.state as { jump?: number } | null)?.jump;
  const goToRef = useRef(goTo);
  goToRef.current = goTo;
  useEffect(() => {
    if (!jump || !recipes) return;
    const i = recipes.findIndex((r) => r.id === recipeId && !r.favouriteCopy);
    // The Contents can be several pages long: its button always goes to the first.
    if (i >= 0 && (i !== index || recipeId === CONTENTS_ID)) goToRef.current(i);
    // Only when a new jump arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump]);

  if (error) return <p role="alert" className="p-6 text-accent">Couldn't load the book: {error}</p>;
  // Wait for the family and the pairings too: the tablet/laptop pages are measured once, with both.
  if (!own || !recipes || ratingsStatus === "loading" || !pairs.rows) return <p className="p-6 text-ink-soft">Opening the book…</p>;
  if (own.length === 0) {
    return (
      <div className="mx-auto max-w-md px-6 py-16 text-center">
        <h2 className="text-3xl font-semibold">The book is empty</h2>
        <p className="mt-2 text-ink-soft">Import your first recipe and it will appear here as a page.</p>
        <Link to="/import" className="btn-primary mt-6">Import a recipe</Link>
      </div>
    );
  }

  const at = Math.min(index, recipes.length - 1);
  const current = recipes[at];
  const isRecipe = !!current && !current.contents;

  /** Switch Chapters / Cuisine, staying on the same recipe. */
  function arrange(a: Arrangement) {
    if (a === arrangement) return;
    try {
      localStorage.setItem(ARRANGE_KEY, a);
    } catch {
      /* private browsing: just not remembered */
    }
    const id = current?.divider ? null : current?.id;
    setArrangement(a);
    // The new order is made on the next render; the book reopens at this recipe (or the start).
    setTurnedTo(null);
    if (id) navigate(`/book/${id}`, { replace: true });
    setReopenAt(id ?? null);
  }

  const tabProps = {
    sections: arranged!.sections,
    activeId: arranged!.sectionOf[at] ?? null,
    onSelect: goTo,
    label: arrangement === "cuisine" ? "Countries" : "Chapters",
  };
  const toggle = <ArrangeToggle value={arrangement} onChange={arrange} stacked={layout === "wide"} />;

  const mooseButtons = (variant: "bar" | "float") => (
    <>
      <AskMooseButton key={current.id} recipeId={current.id} recipeTitle={current.title} variant={variant} onNoteSaved={noteSaved} />
      <LeftoversButton key={`l-${current.id}`} recipeId={current.id} recipeTitle={current.title} variant={variant} onNoteSaved={noteSaved} />
    </>
  );

  // An arrow function made after the checks above, so TypeScript knows `recipes` is loaded here.
  const view = () => {
  if (layout === "phone") {
    return (
      // Short screens: nothing here has a fixed height — the page scrolls and the chips scroll away.
      <div className="flex h-full min-h-0 flex-1 flex-col short:h-auto short:flex-none">
        <ChapterChips {...tabProps} lead={toggle} />
        <div className="relative min-h-0 flex-1 short:flex-none">
          <PhonePager key={arrangement} ref={pagerRef} recipes={recipes} startIndex={index} onPageChange={onPageChange} short={short} />
        </div>
        {/* Short screens: a small floating flame button instead of the full-width bar */}
        <div className="fixed right-[max(0.75rem,env(safe-area-inset-right))] bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 hidden items-center gap-2 short:flex">
          <span className="rounded-full bg-paper/90 px-2 py-0.5 text-xs text-ink-soft shadow-sm" aria-live="polite">
            {index + 1} / {recipes.length}
          </span>
          {isRecipe && (
            <>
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
            </>
          )}
        </div>
        <div className="sticky bottom-0 z-20 flex items-center gap-3 border-t border-rule bg-paper/95 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur short:hidden">
          {isRecipe ? (
            <>
              <AskMooseButton key={current.id} recipeId={current.id} recipeTitle={current.title} variant="bar" onNoteSaved={noteSaved} />
              <LeftoversButton key={`l-${current.id}`} recipeId={current.id} recipeTitle={current.title} variant="bar" onNoteSaved={noteSaved} />
              <Link to={`/cook/${current.id}`} className="btn-cook flex-1">
                Start cooking
              </Link>
            </>
          ) : (
            <p className="flex min-h-14 flex-1 items-center text-lg font-semibold">{current.contents?.some((r) => r.kind === "recipe") ? "Swipe to see the recipes →" : "Swipe to turn the page →"}</p>
          )}
          <span className="shrink-0 text-sm text-ink-soft" aria-live={short ? "off" : "polite"}>
            {index + 1} / {recipes.length}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-[#ECE2CE]">
      {layout === "tablet" && <ChapterChips {...tabProps} lead={toggle} />}
      <div className="flex min-h-0 flex-1">
        <PaginatedBook
          // The pages are measured once, warnings included: if the family or its allergies only load
          // on a later try, the book is laid out again (at the same recipe).
          key={`${arrangement}-${ratingsStatus}-${tastesStatus}`}
          ref={bookRef}
          recipes={recipes}
          mode={layout === "wide" ? "spread" : "single"}
          startRecipe={index}
          onRecipeChange={onPageChange}
          twoColumnIngredients={twoColumns}
          rail={layout === "wide" ? <ChapterEdgeTabs {...tabProps} lead={toggle} /> : undefined}
          // In the rail, not floating: floating there they'd cover the last chapter tabs.
          railFoot={layout === "wide" ? <div className="flex min-h-14 shrink-0 justify-center gap-3">{isRecipe && mooseButtons("bar")}</div> : undefined}
        />
      </div>
      {isRecipe && layout === "tablet" && mooseButtons("float")}
    </div>
  );
  };

  return (
    <PairingsProvider recipes={own} data={pairs}>
      <PhotoChange.Provider value={photoChanged}>{view()}</PhotoChange.Provider>
    </PairingsProvider>
  );
}
