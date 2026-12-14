import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router";
import { supabase } from "../../lib/supabase";
import { photoLinks } from "../../lib/photos";
import { ingredientLine } from "../../lib/format";
import { FAVOURITES_MIN_AVERAGE, favouritesChapter } from "../../lib/chapters";
import { familyAverage } from "../ratings/RatingsProvider";
import type { Chapter, FamilyMember, Ingredient, Rating } from "../../lib/types";
import {
  field, forgetSearches, makeSearchable, pieces, recentSearches, rememberSearch, search, searchTerms,
  type FieldKind, type Hit, type MatchPart, type Searchable,
} from "../../lib/search";
import { hasWeeknight, WeeknightBadges, WeeknightFilter } from "../../components/Weeknight";
import { WEEKNIGHT_TAGS, type WeeknightTag } from "../../lib/weeknight";

/*
 * Search: a magnifying glass in the top bar opens a search box (keyboard ready). Results come as you
 * type, from recipe titles, ingredients, tags, notes (and family notes) and chapter names, all searched
 * in the app. Dungeon recipes are left out unless "Include the Dungeon" is on.
 */

interface Found {
  id: string;
  title: string;
  chapter: { name: string; colour: string } | null;
  dungeon: boolean;
  photo: string | null;
  stars: { avg: number; count: number } | null;
  weeknight: string[];
}

interface SearchData {
  recipes: Map<string, Found>;
  items: Searchable[];
  loadedAt: number;
}

type RecipeRowForSearch = {
  id: string;
  title: string;
  ingredients: Ingredient[] | null;
  tags: string[] | null;
  notes: string | null;
  dungeon_at: string | null;
  hero_image_path: string | null;
  weeknight_tags: string[] | null;
  chapters: Pick<Chapter, "name" | "colour"> | null;
  family_notes: { body: string }[] | null;
};

// Loaded once and kept for the visit; opening search again refreshes it quietly in the background.
let cached: SearchData | null = null;
let loading: Promise<SearchData> | null = null;
const STALE_MS = 30_000;

async function load(): Promise<SearchData> {
  const [rc, ch, m, r] = await Promise.all([
    supabase
      .from("recipes")
      .select("id, title, ingredients, tags, notes, dungeon_at, hero_image_path, weeknight_tags, chapters(name, colour), family_notes(body)")
      .is("parent_recipe_id", null),
    supabase.from("chapters").select("*").order("sort_order"),
    supabase.from("family_members").select("id, display_name, is_kid, sort_order"),
    supabase.from("ratings").select("recipe_id, member_id, stars, comment"),
  ]);
  if (rc.error) throw new Error(rc.error.message);
  const rows = (rc.data ?? []) as unknown as RecipeRowForSearch[];
  // Ratings are optional: search still works without them.
  const members = (m.data ?? []) as FamilyMember[];
  const byRecipe: Record<string, Record<string, Rating>> = {};
  for (const x of (r.data ?? []) as Rating[]) (byRecipe[x.recipe_id] ??= {})[x.member_id] = x;
  const fav = favouritesChapter((ch.data ?? []) as Chapter[]);

  const paths = rows.map((x) => x.hero_image_path).filter((p): p is string => !!p);
  const links = paths.length ? await photoLinks(paths).catch(() => ({}) as Record<string, string>) : {};

  const recipes = new Map<string, Found>();
  const items: Searchable[] = [];
  for (const x of rows) {
    const stars = members.length ? familyAverage(byRecipe[x.id] ?? {}, members) : null;
    const isFav = !!fav && !x.dungeon_at && (stars?.avg ?? 0) >= FAVOURITES_MIN_AVERAGE;
    recipes.set(x.id, {
      id: x.id,
      title: x.title,
      chapter: x.chapters ? { name: x.chapters.name, colour: x.chapters.colour } : null,
      dungeon: !!x.dungeon_at,
      photo: x.hero_image_path ? links[x.hero_image_path] ?? null : null,
      stars,
      weeknight: x.weeknight_tags ?? [],
    });
    items.push(
      makeSearchable(x.id, [
        field("title", x.title),
        field("chapter", x.chapters?.name),
        isFav ? field("chapter", fav!.name) : null,
        ...(x.tags ?? []).map((t) => field("tag", t)),
        ...WEEKNIGHT_TAGS.filter((t) => x.weeknight_tags?.includes(t.key)).map((t) => field("tag", t.label.toLowerCase())),
        ...(x.ingredients ?? []).map((i) => {
          const { amount, item, prep } = ingredientLine(i);
          return field("ingredient", [amount, item].filter(Boolean).join(" ") + (prep ? `, ${prep}` : ""));
        }),
        ...(x.notes ?? "").split(/\r?\n/).map((n) => field("note", n)),
        ...(x.family_notes ?? []).map((n) => field("note", n.body)),
      ]),
    );
  }
  return { recipes, items, loadedAt: Date.now() };
}

function getData(force = false): Promise<SearchData> {
  if (cached && !force) return Promise.resolve(cached);
  loading ??= load()
    .then((d) => (cached = d))
    .finally(() => (loading = null));
  return loading;
}

/** The magnifying-glass button for the top bar, and the search screen it opens. */
export function SearchButton() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const location = useLocation();

  const show = useCallback(() => {
    // Drawn at once, then focused while still inside the tap, so phones bring up the keyboard.
    flushSync(() => setOpen(true));
    input.current?.focus();
  }, []);
  const hide = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => button.current?.focus());
  }, []);

  // Moving to another page (a result, or the phone's back button) closes search.
  useEffect(() => setOpen(false), [location.key]);

  // "/" or Ctrl+K (Cmd+K on a Mac) opens search on a keyboard.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable=true]");
      if ((e.key === "/" && !typing && !e.ctrlKey && !e.metaKey) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show]);

  return (
    <>
      <button ref={button} type="button" onClick={show} aria-label="Search recipes" title="Search (/)" aria-haspopup="dialog"
        className="tap grid place-items-center rounded-lg px-2 text-ink hover:bg-paper-deep sm:px-2.5">
        <SearchIcon className="size-6" />
      </button>
      {open && <SearchScreen inputRef={input} onClose={hide} />}
    </>
  );
}

function SearchScreen({ inputRef, onClose }: { inputRef: React.RefObject<HTMLInputElement | null>; onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [withDungeon, setWithDungeon] = useState(false);
  const [weeknight, setWeeknight] = useState<WeeknightTag | null>(null);
  const [data, setData] = useState<SearchData | null>(cached);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState(recentSearches);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const deferred = useDeferredValue(query);

  useEffect(() => {
    let live = true;
    const stale = !cached || Date.now() - cached.loadedAt > STALE_MS;
    getData(stale && !!cached)
      .then((d) => live && setData(d))
      .catch((e: Error) => live && !cached && setError(e.message));
    return () => {
      live = false;
    };
  }, []);

  // Esc closes; the page behind doesn't scroll.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const terms = useMemo(() => searchTerms(deferred), [deferred]);
  const hits = useMemo(() => {
    if (!data || (!terms.length && !weeknight)) return [];
    const items = data.items.filter((i) => {
      const r = data.recipes.get(i.id);
      return (withDungeon || !r?.dungeon) && hasWeeknight(r?.weeknight, weeknight);
    });
    return terms.length ? search(items, terms) : everything(items, data.recipes);
  }, [data, terms, withDungeon, weeknight]);
  const hiddenInDungeon = useMemo(() => {
    if (withDungeon || !data || (!terms.length && !weeknight)) return 0;
    const items = data.items.filter((i) => data.recipes.get(i.id)?.dungeon && hasWeeknight(data.recipes.get(i.id)?.weeknight, weeknight));
    return terms.length ? search(items, terms).length : items.length;
  }, [data, terms, withDungeon, weeknight]);

  useEffect(() => setActive(0), [deferred, withDungeon, weeknight]);

  function openRecipe(hit: Hit) {
    const r = data?.recipes.get(hit.id);
    if (!r) return;
    setRecent(rememberSearch(query));
    if (r.dungeon) navigate(`/dungeon?show=${r.id}`);
    else navigate(`/book/${r.id}`, { state: { jump: Date.now() } });
    onClose();
  }

  function onInputKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.max(0, Math.min(hits.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
      setActive(next);
      listRef.current?.children[next]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (hits[active]) openRecipe(hits[active]);
      else if (query.trim()) setRecent(rememberSearch(query));
      // Phones: Enter hides the keyboard so the results can be seen.
      if (!hits[active]) inputRef.current?.blur();
    }
  }

  const pickQuery = (q: string) => {
    setQuery(q);
    inputRef.current?.focus();
  };

  const searching = deferred.trim().length > 0 || !!weeknight;
  const chosen = WEEKNIGHT_TAGS.find((t) => t.key === weeknight);

  return createPortal(
    <div className="fixed inset-0 z-50 flex bg-paper sm:bg-ink/45 sm:p-6 sm:pt-[max(1.5rem,6svh)]"
      onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Search recipes"
        className="flex h-full w-full flex-col bg-paper pt-[env(safe-area-inset-top)] sm:mx-auto sm:h-auto sm:max-h-full sm:max-w-2xl sm:self-start sm:overflow-hidden sm:rounded-2xl sm:pt-0 sm:shadow-2xl">
        {/* The box */}
        <div className="flex items-center gap-2 border-b border-rule p-3">
          <div className="relative min-w-0 flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-ink-soft" />
            <input
              ref={inputRef}
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label="Search recipes"
              aria-controls="search-results"
              aria-activedescendant={hits[active] ? `result-${hits[active].id}` : undefined}
              placeholder="Recipes, ingredients, tags…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onInputKey}
              className="field h-13 w-full pr-12 pl-10 text-lg [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button type="button" onClick={() => pickQuery("")} aria-label="Clear search"
                className="absolute top-1/2 right-0.5 grid size-11 -translate-y-1/2 place-items-center rounded-full text-xl text-ink-soft hover:bg-paper-deep">
                ×
              </button>
            )}
          </div>
          <button type="button" onClick={onClose} className="tap shrink-0 rounded-lg px-3 font-semibold text-accent hover:bg-paper-deep">
            Close
          </button>
        </div>

        {/* ⚡ Quick, 🍲 Slow cooker, ❄️ Make-ahead */}
        <WeeknightFilter value={weeknight} onChange={setWeeknight} scroll className="border-b border-rule px-3 py-2" />

        {/* Recent searches and the Dungeon toggle */}
        <div className="flex flex-wrap items-center gap-2 border-b border-rule px-3 py-2">
          {recent.length > 0 && (
            <div className="flex min-w-0 flex-1 basis-full items-center gap-2 overflow-x-auto [scrollbar-width:none] sm:basis-0" role="group" aria-label="Recent searches">
              {recent.map((q) => (
                <button key={q} type="button" onClick={() => pickQuery(q)}
                  className="tap shrink-0 rounded-full border border-rule bg-paper-deep/60 px-4 text-base whitespace-nowrap hover:bg-paper-deep">
                  <span aria-hidden className="mr-1 text-ink-soft">↺</span>{q}
                </button>
              ))}
              <button type="button" onClick={() => { forgetSearches(); setRecent([]); }}
                className="tap shrink-0 rounded-full px-3 text-sm text-ink-soft underline underline-offset-2 hover:text-ink">
                Clear
              </button>
            </div>
          )}
          <button type="button" role="switch" aria-checked={withDungeon} onClick={() => setWithDungeon((v) => !v)}
            className="tap ml-auto inline-flex shrink-0 items-center gap-2 rounded-full px-2 text-sm font-semibold text-ink-soft hover:bg-paper-deep">
            <span aria-hidden className={`relative inline-block h-6 w-10 rounded-full transition-colors ${withDungeon ? "bg-[#4A3F5C]" : "bg-rule"}`}>
              <span className={`absolute top-0.5 size-5 rounded-full bg-paper shadow transition-[left] ${withDungeon ? "left-[1.125rem]" : "left-0.5"}`} />
            </span>
            Include the Dungeon
          </button>
        </div>

        {/* Results */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)] sm:max-h-[65svh]">
          {error ? (
            <p role="alert" className="p-4 text-accent">Couldn't load the recipes to search: {error}</p>
          ) : !data ? (
            <p className="p-4 text-ink-soft" role="status">Gathering the recipes…</p>
          ) : !searching ? (
            <p className="p-4 text-ink-soft">
              Search {data.recipes.size} recipes by name, ingredient, tag, note or chapter — e.g. “chick”, “lemon”, “soups”.
            </p>
          ) : hits.length === 0 ? (
            <div className="px-4 py-10 text-center" role="status">
              <p className="text-lg font-semibold">
                {deferred.trim() ? `No ${chosen ? `${chosen.emoji} ${chosen.label} ` : ""}recipes found for “${deferred.trim()}”` : `No ${chosen!.emoji} ${chosen!.label} recipes yet`}
              </p>
              {hiddenInDungeon > 0 && (
                <button type="button" onClick={() => setWithDungeon(true)} className="tap mt-2 text-ink-soft underline underline-offset-4">
                  {hiddenInDungeon} in the Dungeon — show {hiddenInDungeon === 1 ? "it" : "them"}
                </button>
              )}
              <p className="mt-3">
                <Link to="/spin" onClick={onClose} className="tap inline-flex items-center gap-2 rounded-xl bg-[#E3B04B]/25 px-5 text-lg font-semibold text-accent hover:bg-[#E3B04B]/40">
                  Spin the wheel instead?
                </Link>
              </p>
            </div>
          ) : (
            <>
              <p className="px-4 pt-3 pb-1 text-sm text-ink-soft" role="status" aria-live="polite">
                {hits.length === 60 ? "Best 60 matches" : `${hits.length} ${hits.length === 1 ? "recipe" : "recipes"}`}
                {hiddenInDungeon > 0 && ` · ${hiddenInDungeon} more in the Dungeon`}
              </p>
              <ul id="search-results" ref={listRef} role="listbox" aria-label="Results" className="px-2 pb-3">
                {hits.map((hit, i) => (
                  <Result key={hit.id} id={`result-${hit.id}`} hit={hit} recipe={data.recipes.get(hit.id)!} active={i === active}
                    onOpen={() => openRecipe(hit)} onHover={() => setActive(i)} />
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A chip on and nothing typed: every recipe with that tag, A to Z. */
function everything(items: Searchable[], recipes: Map<string, Found>): Hit[] {
  return items
    .map((i) => recipes.get(i.id)!)
    .filter(Boolean)
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((r) => ({ id: r.id, score: 0, title: { kind: "title" as const, text: r.title, ranges: [] }, parts: [] }));
}

const KIND_LABEL: Record<FieldKind, string> = { title: "title", chapter: "chapter", tag: "tag", ingredient: "ingredient", note: "note" };

function Result({ id, hit, recipe, active, onOpen, onHover }: {
  id: string;
  hit: Hit;
  recipe: Found;
  active: boolean;
  onOpen: () => void;
  onHover: () => void;
}) {
  return (
    <li id={id} role="option" aria-selected={active}>
      <button type="button" onClick={onOpen} onMouseMove={active ? undefined : onHover}
        className={`flex min-h-20 w-full items-center gap-3 rounded-xl p-2 text-left ${active ? "bg-paper-deep" : "hover:bg-paper-deep/60"}`}>
        {recipe.photo ? (
          <img src={recipe.photo} alt="" loading="lazy" decoding="async" className="size-16 shrink-0 rounded-lg object-cover" />
        ) : (
          <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-lg font-display text-2xl font-semibold text-paper"
            style={{ background: recipe.chapter?.colour ?? "#C9B48D" }}>
            {recipe.title.trim()[0]?.toUpperCase()}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block font-display text-lg leading-snug font-semibold"><Marked part={hit.title} /></span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-ink-soft">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ background: recipe.chapter?.colour ?? "#C9B48D" }} />
              {recipe.chapter?.name ?? "No chapter"}
            </span>
            {recipe.dungeon && <span className="rounded-full bg-[#4A3F5C] px-2 text-xs leading-5 font-semibold text-paper">Dungeon</span>}
            <WeeknightBadges tags={recipe.weeknight} size="sm" />
            {recipe.stars && (
              <span aria-label={`Family average ${recipe.stars.avg.toFixed(1)} stars from ${recipe.stars.count}`}>
                <span aria-hidden className="text-[#D99A1E]">★</span> {recipe.stars.avg.toFixed(1)}
                <span className="text-ink-soft/80"> ({recipe.stars.count})</span>
              </span>
            )}
          </span>
          {hit.parts.map((p, k) => (
            <span key={k} className="mt-0.5 line-clamp-2 text-sm leading-snug">
              <span className="text-ink-soft">{KIND_LABEL[p.kind]}: </span>
              <Marked part={p} maxLen={90} />
            </span>
          ))}
        </span>
      </button>
    </li>
  );
}

function Marked({ part, maxLen }: { part: MatchPart; maxLen?: number }) {
  return (
    <>
      {pieces(part, maxLen).map((p, i) =>
        p.hit ? <mark key={i} className="rounded-sm bg-[#FFE08A] px-px text-ink">{p.text}</mark> : <span key={i}>{p.text}</span>,
      )}
    </>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </svg>
  );
}
