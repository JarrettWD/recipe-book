import { useCallback, useState } from "react";
import { Link } from "react-router";
import { supabase } from "../../lib/supabase";
import { useLive } from "./api";

/*
 * "Not in the book yet" (Owner and Editors): the dishes people typed in "Request a dinner", with who asked and
 * when. Planning a request or saying "No thanks" keeps it here. The database takes it off when a recipe whose
 * title has all its words is added, or the one imported with "Import it"; "Dismiss" takes it off too.
 */

type Wish = { id: string; dish: string; note: string | null; requester_name: string; created_at: string };
/** One dish, with everyone who asked for it */
type Group = { key: string; dish: string; asks: Wish[] };

const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

function grouped(wishes: Wish[]): Group[] {
  const out = new Map<string, Group>();
  for (const w of wishes) {
    const key = w.dish.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() || w.dish;
    const g = out.get(key);
    if (g) g.asks.push(w);
    else out.set(key, { key, dish: w.dish, asks: [w] });
  }
  return [...out.values()];
}

/** "Find a recipe online" (Try something new, for this dish) and "Import it". */
export function WishLinks({ dish, className = "" }: { dish: string; className?: string }) {
  const q = encodeURIComponent(dish);
  return (
    <>
      <Link to={`/ideas?dish=${q}`} className={`btn-ghost min-h-12 text-center leading-tight ${className}`}>🔎 Find a recipe online</Link>
      <Link to={`/import?wish=${q}`} className={`btn-ghost min-h-12 text-center leading-tight ${className}`}>📥 Import it</Link>
    </>
  );
}

export function WishList() {
  const [wishes, setWishes] = useState<Wish[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("recipe_wishes").select("id, dish, note, requester_name, created_at").order("created_at", { ascending: false });
    setError(error ? `Couldn't load the wish list: ${error.message}` : null);
    if (data) setWishes(data as Wish[]);
  }, []);
  useLive(["recipe_wishes"], "wishes", load);

  async function dismiss(g: Group) {
    const ids = g.asks.map((a) => a.id);
    setWishes((cur) => cur.filter((w) => !ids.includes(w.id)));
    const { error } = await supabase.from("recipe_wishes").delete().in("id", ids);
    await load();
    if (error) setError(`Couldn't take that off the list: ${error.message}`);
  }

  if (error && !wishes.length) return <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">{error}</p>;
  if (!wishes.length) return null;
  const groups = grouped(wishes);
  return (
    <details className="mt-4 rounded-2xl border border-[#C9A227]/60 bg-[#FFF3C4]/60">
      <summary className="tap flex min-h-14 cursor-pointer items-center gap-2 px-4 font-display text-xl font-semibold">
        <span aria-hidden>💭</span> Not in the book yet ({groups.length})
        <span aria-hidden className="ml-auto text-ink-soft">▾</span>
      </summary>
      <div className="px-4 pb-3">
        <p className="text-ink-soft">Dishes people asked for that need a recipe. Each one goes away when you add a recipe for it.</p>
        {error && <p role="alert" className="mt-2 rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
        <ul className="divide-y divide-[#C9A227]/40">
          {groups.map((g) => (
            <li key={g.key} className="py-3">
              <p className="text-lg font-semibold break-words">{g.dish}</p>
              {g.asks.map((a) => (
                <p key={a.id} className="break-words text-ink-soft">{a.requester_name || "Someone"}, {when(a.created_at)}{a.note && <>: “{a.note}”</>}</p>
              ))}
              <div className="mt-2 flex flex-wrap gap-2">
                <WishLinks dish={g.dish} className="min-w-[calc(50%-0.25rem)] flex-1 px-2 sm:min-w-0 sm:flex-none sm:px-5" />
                <button type="button" className="btn-ghost h-12 w-full sm:w-auto" onClick={() => void dismiss(g)} aria-label={`Dismiss ${g.dish}`}>Dismiss</button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
