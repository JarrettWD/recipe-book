import { useId, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import type { BookRecipe } from "../../lib/types";
import { Sheet } from "../plan/Sheet";
import { usePairings, type Pairing } from "./PairingsProvider";
import { SidesSheet } from "./Sides";

/*
 * "Goes well with" on every recipe page: up to 3 small cards (2 and "+4 more" when there are more).
 *
 * Tablet/laptop pages are measured once and must not overflow, so for Owner/Editor the row is always the
 * same height, linked dishes or not; everyone else sees it only when there's something linked (they can't
 * change that). The rest opens in a pop-up outside the page. Swipes turn the page, so nothing here scrolls
 * sideways, and every tappable thing is a real <button> or <a> whose contents ignore pointer events.
 */

const CARD = "tap flex h-32 w-full min-w-0 flex-col overflow-hidden rounded-xl border border-rule bg-white/70 text-left hover:bg-paper-deep";

export function GoesWellWith({ recipe }: { recipe: BookRecipe }) {
  const { editor, pairingsOf } = usePairings();
  const [open, setOpen] = useState<"list" | "sides" | null>(null);
  const headingId = useId();
  const list = pairingsOf(recipe.id);
  if (!editor && !list.length) return null;
  const shown = list.length > 3 ? list.slice(0, 2) : list;

  // Wide pages: beside the heading, which saves a row (often a whole page). Narrow ones: below the cards.
  const buttons = (
    <>
      <button type="button" onClick={() => setOpen("list")} className="btn-ghost h-12 px-3 text-base whitespace-nowrap">
        <span className="pointer-events-none">＋ Link a dish</span>
      </button>
      <button type="button" onClick={() => setOpen("sides")} className="btn-ghost h-12 px-3 text-base whitespace-nowrap">
        <span className="pointer-events-none">🫎 Suggest sides</span>
      </button>
    </>
  );

  return (
    <section aria-labelledby={headingId} className="@container">
      <div className="flex h-12 items-center justify-between gap-2">
        <h3 id={headingId} className="font-display text-xl font-semibold">Goes well with</h3>
        {editor && list.length > 0 && (
          <button type="button" onClick={() => setOpen("list")} className="tap rounded-lg px-3 text-base font-semibold text-accent hover:bg-paper-deep @lg:hidden" aria-label="Change what it goes well with">
            <span className="pointer-events-none">Edit</span>
          </button>
        )}
        {editor && <div className="hidden gap-2 @lg:flex">{buttons}</div>}
      </div>
      {list.length ? (
        <ul className="grid h-32 grid-cols-3 gap-2 @lg:mt-1">
          {shown.map((p) => (
            <li key={p.id} className="min-w-0"><PairCard pairing={p} onTyped={() => setOpen("list")} /></li>
          ))}
          {list.length > 3 && (
            <li className="min-w-0">
              <button type="button" onClick={() => setOpen("list")} className={`${CARD} items-center justify-center`}>
                <span className="pointer-events-none font-display text-2xl font-semibold">+{list.length - 2}</span>
                <span className="pointer-events-none">more</span>
              </button>
            </li>
          )}
        </ul>
      ) : (
        <p className="grid h-32 place-items-center rounded-xl border-2 border-dashed border-rule px-4 text-center text-ink-soft @lg:mt-1">
          Nothing linked yet. Which sides, salads, breads or desserts go with it?
        </p>
      )}
      {editor && <div className="grid grid-cols-2 gap-2 pt-2 @lg:hidden">{buttons}</div>}
      {open === "list" && <PairingsSheet recipe={recipe} onClose={() => setOpen(null)} />}
      {open === "sides" && <SidesSheet recipe={recipe} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Photo (or the chapter's colour when there isn't one yet). */
function Picture({ recipe, className }: { recipe: BookRecipe | null; className: string }) {
  return recipe?.heroUrl ? (
    <img src={recipe.heroUrl} alt="" draggable={false} className={`pointer-events-none shrink-0 object-cover ${className}`} />
  ) : (
    <span aria-hidden className={`pointer-events-none grid shrink-0 place-items-center text-3xl ${className}`}
      style={{ background: `color-mix(in srgb, ${recipe?.chapters?.colour ?? "#C9B48D"} 35%, #FFFDF8)` }}>
      {recipe ? "🍽️" : "✏️"}
    </span>
  );
}

function PairCard({ pairing, onTyped }: { pairing: Pairing; onTyped: () => void }) {
  const inside = (
    <>
      <Picture recipe={pairing.recipe} className="h-14 w-full" />
      <span className="pointer-events-none mx-2 my-1.5 line-clamp-3 text-sm leading-snug font-semibold break-words">{pairing.title}</span>
    </>
  );
  return pairing.recipe ? (
    // `jump` turns the open book to that recipe.
    <Link to={`/book/${pairing.recipe.id}`} state={{ jump: Date.now() }} className={CARD} title={pairing.title} draggable={false}>{inside}</Link>
  ) : (
    <button type="button" onClick={onTyped} className={CARD} title={pairing.title}>{inside}</button>
  );
}

const SIDE_CHAPTERS = /side|salad|bread|bak|dessert/i;
const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

/** Everything linked (Owner/Editor can remove), and the "Link a dish" search. */
function PairingsSheet({ recipe, onClose }: { recipe: BookRecipe; onClose: () => void }) {
  const { editor, recipes, pairingsOf, add, remove } = usePairings();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searchId = useId();
  const linked = pairingsOf(recipe.id);

  const words = plain(q).split(/\s+/).filter(Boolean);
  const choices = recipes
    .filter((r) => r.id !== recipe.id && !linked.some((p) => p.recipe?.id === r.id))
    .filter((r) => {
      const text = plain([r.title, r.chapters?.name, ...(r.tags ?? [])].join(" "));
      return words.every((w) => text.includes(w));
    })
    // Sides, salads, baking and desserts first
    .sort((a, b) => Number(!SIDE_CHAPTERS.test(a.chapters?.name ?? "")) - Number(!SIDE_CHAPTERS.test(b.chapters?.name ?? "")) || a.title.localeCompare(b.title));

  async function run(key: string, job: Promise<string | null>) {
    setBusy(key);
    setError(await job);
    setBusy(null);
  }
  const typed = q.trim().slice(0, 80);
  const row = (r: BookRecipe | null, title: string, sub: string | undefined, action: ReactNode, onOpen?: () => void) => (
    <div className="flex items-center gap-3 rounded-xl border border-rule bg-white/70 p-2">
      <Picture recipe={r} className="size-14 rounded-lg" />
      <div className="min-w-0 flex-1">
        {onOpen ? (
          <button type="button" onClick={onOpen} className="tap w-full text-left text-lg leading-snug font-semibold text-accent underline underline-offset-4">{title}</button>
        ) : (
          <p className="text-lg leading-snug font-semibold">{title}</p>
        )}
        {sub && <p className="text-sm text-ink-soft">{sub}</p>}
      </div>
      {action}
    </div>
  );

  return (
    <Sheet heading={`Goes well with ${recipe.title}`} onClose={onClose}>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {error && <p role="alert" className="mb-3 rounded-xl bg-accent/10 p-3 text-accent">{error}</p>}
        {linked.length > 0 && (
          <ul className="space-y-2" aria-label="Linked now">
            {linked.map((p) => (
              <li key={p.id}>
                {row(p.recipe, p.title, p.recipe ? p.recipe.chapters?.name : "Typed dish, not in the book",
                  editor && (
                    <button type="button" className="btn-ghost h-12 shrink-0" disabled={!!busy} aria-label={`Remove ${p.title}`} onClick={() => void run(p.id, remove(p.id))}>
                      {busy === p.id ? "…" : "Remove"}
                    </button>
                  ),
                  p.recipe ? () => {
                    onClose();
                    navigate(`/book/${p.recipe!.id}`, { state: { jump: Date.now() } });
                  } : undefined)}
              </li>
            ))}
          </ul>
        )}
        {editor && (
          <section className={linked.length ? "mt-6" : ""}>
            <label htmlFor={searchId} className="font-display text-xl font-semibold">＋ Link a dish</label>
            <p className="text-ink-soft">It shows on both recipes' pages.</p>
            <input id={searchId} type="search" className="field mt-2 h-14 text-lg" placeholder="Search our recipes" maxLength={80}
              value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" enterKeyHint="search" />
            <ul className="mt-3 space-y-2" aria-label="Recipes to link">
              {choices.map((r) => (
                <li key={r.id}>
                  {row(r, r.title, r.chapters?.name,
                    <button type="button" className="btn-primary h-12 shrink-0" disabled={!!busy} aria-label={`Link ${r.title}`} onClick={() => void run(r.id, add(recipe.id, { recipeId: r.id }))}>
                      {busy === r.id ? "…" : "Link"}
                    </button>)}
                </li>
              ))}
            </ul>
            {!choices.length && <p className="mt-3 text-ink-soft">{typed ? "No recipe like that in our book." : "Every recipe is linked already."}</p>}
            {typed && !linked.some((p) => plain(p.title) === plain(typed)) && (
              <button type="button" className="btn-ghost mt-3 min-h-14 w-full text-base" disabled={!!busy}
                onClick={() => void run("typed", add(recipe.id, { label: typed }).then((e) => (e ? e : (setQ(""), null))))}>
                ✏️ Add “{typed}” as a typed dish
              </button>
            )}
          </section>
        )}
      </div>
    </Sheet>
  );
}
