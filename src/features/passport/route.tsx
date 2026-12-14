import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { Profile } from "../../lib/types";
import { iso } from "../plan/week";
import { Sheet } from "../plan/Sheet";
import { WorldMap } from "./WorldMap";
import { Celebration, PassportStamp } from "./Stamps";
import { COUNTRIES, CONTINENTS, countryByCode, flagOf } from "./countries";
import {
  addStamp, askOrigin, loadMembers, longDate, loadStamps, memberColour, milestones, newMilestones, removeStamp, stampDate,
  type Member, type Milestone, type Stamp,
} from "./api";

/*
 * The cooking passport: a booklet page for each family-list name with a stamp for every country they've
 * tasted, their map coloured in, milestones, and "Where should we go next?".
 * - Everyone can look (Viewers too).
 * - Owner/Editor: add a stamp for anyone (any country, any day) and remove stamps; fill in where
 *   recipes are from.
 * - Kid: gets stamps with "I tried it!" on a recipe; can't remove any.
 */

type BookRecipe = { id: string; title: string; origin_country: string | null; dungeon_at: string | null };

/** Countries with well-loved family cooking, for "Where should we go next?" when the book has nothing new. */
const NEXT_IDEAS = ["IT", "MX", "JP", "IN", "GR", "TH", "MA", "FR", "ES", "LB", "VN", "KR", "PE", "ET", "JM", "TR", "BR", "PH", "DE", "IE", "CN", "AR", "NG", "HU", "SE", "AU", "PT", "GB", "ID", "CU"];

export function Component() {
  const { profile } = useAuth();
  if (!profile) return null;
  return <Passport me={profile} />;
}

function Passport({ me }: { me: Profile }) {
  const editor = canEdit(me);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [stamps, setStamps] = useState<Stamp[]>([]);
  const [recipes, setRecipes] = useState<BookRecipe[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [looking, setLooking] = useState<Stamp | null>(null);
  const [party, setParty] = useState<{ name: string; country: string; day: string; reached: Milestone[] } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null); // a stamp just added: it thumps down

  const load = useCallback(async () => {
    const [m, s, r] = await Promise.all([
      loadMembers(),
      loadStamps(),
      supabase.from("recipes").select("id, title, origin_country, dungeon_at").order("title"),
    ]);
    if (m.error || s.error || r.error) return setError((m.error ?? s.error ?? r.error)!.message);
    setMembers(m.members);
    setStamps(s.stamps);
    setRecipes((r.data ?? []) as BookRecipe[]);
    // Open on your own passport (or the first one).
    setWho((cur) => cur ?? (m.members.find((x) => x.profile_id === me.id) ?? m.members[0])?.id ?? null);
  }, [me.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const member = members?.find((m) => m.id === who) ?? null;
  const mine = useMemo(() => stamps.filter((s) => s.member_id === who), [stamps, who]);
  const colour = members && who ? memberColour(members, who) : "#1D4E89";
  const recipeTitle = (id: string | null) => recipes.find((r) => r.id === id)?.title;

  async function add(country: string, day: string): Promise<string | null> {
    if (!member) return null;
    const before = mine.map((s) => s.country);
    const { stamp, error } = await addStamp(member.id, country, null, day);
    if (error || !stamp) return error?.message ?? "Couldn't add it.";
    setAdding(false);
    setStamps((cur) => [...cur, stamp]);
    setFresh(stamp.id);
    setParty({ name: member.display_name, country, day: stamp.tried_on, reached: newMilestones(before, [...before, country]) });
    return null;
  }
  async function remove(s: Stamp) {
    const { error } = await removeStamp(s.id);
    if (error) return error.message;
    setLooking(null);
    setStamps((cur) => cur.filter((x) => x.id !== s.id));
    return null;
  }

  if (error) return <p role="alert" className="p-6 text-lg text-accent">Couldn't open the passports: {error}</p>;
  if (!members) return <p className="p-6 text-lg text-ink-soft" role="status">Loading…</p>;

  const countries = mine.map((s) => s.country);
  const continents = new Set(countries.map((c) => countryByCode(c)?.continent));
  const goals = milestones(countries);

  return (
    <div className="mx-auto w-full max-w-5xl px-3 py-4 sm:px-6 sm:py-6">
      <h2 className="font-display text-3xl font-semibold sm:text-4xl">🛂 Our cooking passports</h2>
      <p className="mt-1 text-lg text-ink-soft">A stamp for every country you've tasted. Tap “We made it!” on a recipe, then “I tried it!”.</p>
      <Link to="/globe" className="tap mt-3 inline-flex h-14 items-center gap-2 rounded-full border-4 border-[#FFE08A] bg-[#7B2CBF] px-6 text-lg font-bold text-white shadow-[0_4px_0_#4A1475] active:translate-y-0.5">
        🌍 Spin the globe
      </Link>

      {members.length === 0 ? (
        <p className="mt-6 rounded-2xl border-2 border-dashed border-rule p-6 text-center text-lg text-ink-soft">Add the family's names on the People page to start your passports.</p>
      ) : (
        <>
          {/* Whose passport */}
          <div role="tablist" aria-label="Whose passport" className="mt-4 flex flex-wrap gap-2">
            {members.map((m) => {
              const on = m.id === who;
              const n = stamps.filter((s) => s.member_id === m.id).length;
              return (
                <button key={m.id} type="button" role="tab" aria-selected={on} onClick={() => setWho(m.id)}
                  className={`tap h-14 rounded-full border-2 px-5 text-lg font-semibold ${on ? "text-white" : "bg-white/70 hover:bg-paper-deep"}`}
                  style={on ? { background: memberColour(members, m.id), borderColor: memberColour(members, m.id) } : { borderColor: memberColour(members, m.id), color: memberColour(members, m.id) }}>
                  {m.display_name} <span className={`ml-1 text-base ${on ? "text-white/85" : "text-ink-soft"}`}>· {n}</span>
                </button>
              );
            })}
          </div>

          {member && (
            <article role="tabpanel" aria-label={`${member.display_name}'s passport`}
              className="mt-4 overflow-hidden rounded-3xl border-[3px] shadow-lg md:grid md:grid-cols-2" style={{ borderColor: colour }}>
              {/* Left page: who, the map and milestones */}
              <div className="p-4 text-white sm:p-6" style={{ background: colour }}>
                <p className="text-sm font-bold tracking-[0.3em] text-white/80">PASSPORT · PASSEPORT</p>
                <h3 className="mt-1 font-display text-4xl font-bold">{member.display_name}</h3>
                <p className="mt-1 text-lg text-white/90">
                  {countries.length === 0 ? "No stamps yet: let's go somewhere tasty!" : `${countries.length} ${countries.length === 1 ? "country" : "countries"} tasted · ${continents.size} of ${CONTINENTS.length} continents`}
                </p>
                <div className="mt-4 rounded-2xl bg-white p-1.5">
                  <WorldMap filled={countries} colour={colour} label={`World map: ${member.display_name} has tasted ${countries.map((c) => countryByCode(c)?.name ?? c).join(", ") || "no countries yet"}`} />
                </div>
                <ul className="mt-4 grid grid-cols-2 gap-2">
                  {goals.map((g) => (
                    <li key={g.id} className={`rounded-2xl p-3 ${g.done ? "bg-white text-ink" : "bg-white/15 text-white"}`}>
                      <p className={`text-3xl ${g.done ? "" : "opacity-50 grayscale"}`} aria-hidden>{g.emoji}</p>
                      <p className="font-semibold">{g.title}</p>
                      <p className={`text-sm ${g.done ? "font-semibold text-[#2B8A3E]" : "text-white/85"}`}>{g.done ? "✓ Done!" : g.progress}</p>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Right page: stamps */}
              <div className="passport-page p-4 sm:p-6">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="mr-auto font-display text-2xl font-semibold">Stamps</h3>
                  {editor && (
                    <button type="button" onClick={() => setAdding(true)} className="tap h-12 rounded-full border-2 border-ink/20 bg-white px-4 font-semibold hover:bg-paper-deep">
                      + Add a stamp
                    </button>
                  )}
                </div>
                {mine.length === 0 ? (
                  <p className="mt-4 rounded-2xl border-2 border-dashed border-rule p-6 text-center text-lg text-ink-soft">
                    Empty pages, waiting for stamps! Cook something, tap “We made it!”, then “I tried it!”.
                  </p>
                ) : (
                  <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3">
                    {mine.map((s) => (
                      <li key={s.id}>
                        <button type="button" onClick={() => setLooking(s)} className="tap block w-full rounded-2xl p-1 hover:bg-white/60"
                          aria-label={`${countryByCode(s.country)?.name ?? s.country}, tasted ${stampDate(s.tried_on)}${recipeTitle(s.recipe_id) ? `, ${recipeTitle(s.recipe_id)}` : ""}`}>
                          <PassportStamp country={s.country} day={s.tried_on} isNew={s.id === fresh} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </article>
          )}

          <NextTrip stamps={stamps} recipes={recipes} me={me} />
          {editor && <FillOrigins recipes={recipes} onDone={load} />}
        </>
      )}

      {adding && member && <AddStampSheet member={member} has={countries} onAdd={add} onClose={() => setAdding(false)} />}
      {looking && member && (
        <StampSheet stamp={looking} member={member} recipe={recipes.find((r) => r.id === looking.recipe_id)} editor={editor} onRemove={remove} onClose={() => setLooking(null)} />
      )}
      {party && <Celebration name={party.name} country={party.country} day={party.day} reached={party.reached} onClose={() => setParty(null)} />}
    </div>
  );
}

/** "Where should we go next?": a country nobody has a stamp for, with recipes from there in the book, or a search. */
function NextTrip({ stamps, recipes, me }: { stamps: Stamp[]; recipes: BookRecipe[]; me: Profile }) {
  const options = useMemo(() => {
    const been = new Set(stamps.map((s) => s.country));
    const book = new Map<string, BookRecipe[]>();
    for (const r of recipes) {
      if (r.dungeon_at || !r.origin_country || been.has(r.origin_country) || !countryByCode(r.origin_country)) continue;
      book.set(r.origin_country, [...(book.get(r.origin_country) ?? []), r]);
    }
    const fromBook = [...book.entries()].map(([code, rs]) => ({ code, recipes: rs }));
    // A different starting point each day for the countries we don't have recipes from yet.
    const day = Math.floor(Date.now() / 86_400_000);
    const rest = NEXT_IDEAS.filter((c) => !been.has(c) && !book.has(c));
    const rotated = [...rest.slice(day % Math.max(rest.length, 1)), ...rest.slice(0, day % Math.max(rest.length, 1))];
    return [...fromBook, ...rotated.map((code) => ({ code, recipes: [] as BookRecipe[] }))];
  }, [stamps, recipes]);
  const [i, setI] = useState(0);
  if (!options.length) return null;
  const pick = options[i % options.length];
  const c = countryByCode(pick.code)!;
  return (
    <section aria-labelledby="next-heading" className="mt-6 rounded-3xl border-2 border-[#FFD23F] bg-[#FFF8DC] p-4 sm:p-6">
      <h3 id="next-heading" className="font-display text-2xl font-semibold">✈️ Where should we go next?</h3>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="sm:w-1/2">
          <WorldMap pin={c.code} zoom label={`Map with a pin on ${c.name}`} />
        </div>
        <div className="sm:w-1/2">
          <p className="font-display text-3xl font-bold">
            <span aria-hidden>{flagOf(c.code)} </span>
            {c.name}
          </p>
          <p className="text-lg text-ink-soft">Nobody has a {c.name} stamp yet!</p>
          {pick.recipes.length > 0 ? (
            <>
              <p className="mt-3 font-semibold">In our book from there:</p>
              <ul className="mt-1 space-y-2">
                {pick.recipes.map((r) => (
                  <li key={r.id}>
                    <Link to={`/book/${r.id}`} className="tap flex items-center rounded-xl border border-rule bg-white px-4 text-lg font-semibold hover:bg-paper-deep">
                      📖 {r.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : me.role !== "viewer" ? (
            <Link to={`/ideas?country=${c.code}`} className="btn-primary mt-3 inline-flex h-14 w-full items-center justify-center px-6 text-lg sm:w-auto">
              ✨ Find recipes from {c.name}
            </Link>
          ) : (
            <p className="mt-3">Nothing from {c.name} in our book yet.</p>
          )}
        </div>
      </div>
      {options.length > 1 && (
        <button type="button" onClick={() => setI((n) => n + 1)} className="tap mt-4 h-12 rounded-full border-2 border-ink/15 bg-white px-5 font-semibold hover:bg-paper-deep">
          🔀 Somewhere else
        </button>
      )}
    </section>
  );
}

/** Owner/Editor: fill in where recipes are from, one at a time (Claude, with a checked fun fact). */
function FillOrigins({ recipes, onDone }: { recipes: BookRecipe[]; onDone: () => void }) {
  const missing = recipes.filter((r) => !r.origin_country);
  const [progress, setProgress] = useState<{ done: number; total: number; current: string; failed: string[] } | null>(null);
  if (!missing.length && !progress) return null;
  async function run() {
    const failed: string[] = [];
    for (const [n, r] of missing.entries()) {
      setProgress({ done: n, total: missing.length, current: r.title, failed: [...failed] });
      const res = await askOrigin(r.id, "fill");
      if (res.error) failed.push(`${r.title} (${res.error})`);
    }
    setProgress({ done: missing.length, total: missing.length, current: "", failed });
    onDone();
  }
  const running = progress && progress.done < progress.total;
  return (
    <section className="mt-6 rounded-2xl border-2 border-dashed border-rule p-4">
      {!progress ? (
        <>
          <p className="text-lg">
            🌍 {missing.length} {missing.length === 1 ? "recipe doesn't" : "recipes don't"} say where {missing.length === 1 ? "it's" : "they're"} from yet, so they can't give stamps.
          </p>
          <button type="button" onClick={() => void run()} className="btn-primary mt-3 h-14 w-full px-6 text-lg sm:w-auto">
            Fill them in (about 20 seconds each)
          </button>
        </>
      ) : running ? (
        <p role="status" className="flex items-center gap-3 text-lg">
          <span aria-hidden className="size-6 shrink-0 animate-spin rounded-full border-[3px] border-accent border-t-transparent" />
          Finding where {progress.current} is from… ({progress.done + 1} of {progress.total})
        </p>
      ) : (
        <div role="status">
          <p className="text-lg font-semibold">✓ Done! Open a recipe and tap its “From:” badge to see the map and fun fact.</p>
          {progress.failed.length > 0 && <p className="mt-1 text-accent">Couldn't do: {progress.failed.join("; ")}</p>}
        </div>
      )}
    </section>
  );
}

function AddStampSheet({ member, has, onAdd, onClose }: {
  member: Member;
  has: string[];
  onAdd: (country: string, day: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [country, setCountry] = useState("");
  const [day, setDay] = useState(iso(new Date()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!country) return setError("Choose a country.");
    setBusy(true);
    setError(await onAdd(country, day));
    setBusy(false);
  }
  return (
    <Sheet heading={`Add a stamp for ${member.display_name}`} onClose={onClose}>
      <form onSubmit={submit} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        <p className="text-ink-soft">For food tried somewhere else, like at a restaurant or a friend's. Stamps from recipes come from “I tried it!”.</p>
        <div>
          <label htmlFor="stamp-country" className="label">Country</label>
          <select id="stamp-country" className="field h-14 text-lg" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">Choose…</option>
            {COUNTRIES.filter((c) => !has.includes(c.code)).map((c) => (
              <option key={c.code} value={c.code}>{flagOf(c.code)} {c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="stamp-day" className="label">When</label>
          <input id="stamp-day" type="date" className="field h-14 text-lg" value={day} max={iso(new Date())} onChange={(e) => setDay(e.target.value)} required />
        </div>
        {error && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
        <button type="submit" disabled={busy} className="btn-primary h-14 w-full text-lg">{busy ? "Stamping…" : "🛂 Stamp it"}</button>
      </form>
    </Sheet>
  );
}

function StampSheet({ stamp, member, recipe, editor, onRemove, onClose }: {
  stamp: Stamp;
  member: Member;
  recipe?: BookRecipe;
  editor: boolean;
  onRemove: (s: Stamp) => Promise<string | null>;
  onClose: () => void;
}) {
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = countryByCode(stamp.country);
  return (
    <Sheet heading={`${member.display_name} · ${c?.name ?? stamp.country}`} onClose={onClose}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5 text-center">
        <div className="flex justify-center">
          <PassportStamp country={stamp.country} day={stamp.tried_on} size="lg" />
        </div>
        <p className="text-lg">
          Tasted on {longDate(stamp.tried_on)}
          {c && <span className="text-ink-soft"> · {c.continent}</span>}
        </p>
        {recipe && (
          <Link to={`/book/${recipe.id}`} className="tap inline-flex items-center rounded-xl border border-rule bg-white px-4 text-lg font-semibold hover:bg-paper-deep">
            📖 {recipe.title}
          </Link>
        )}
        {editor && (
          <div className="border-t border-rule pt-4">
            {!sure ? (
              <button type="button" onClick={() => setSure(true)} className="tap h-12 rounded-full px-5 font-semibold text-accent hover:bg-accent/10">Remove this stamp</button>
            ) : (
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" onClick={async () => setError(await onRemove(stamp))} className="tap h-14 rounded-full bg-accent px-6 text-lg font-semibold text-white">
                  Yes, remove it
                </button>
                <button type="button" onClick={() => setSure(false)} className="tap h-14 rounded-full border-2 border-rule px-6 text-lg font-semibold">Keep it</button>
              </div>
            )}
          </div>
        )}
        {error && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
      </div>
    </Sheet>
  );
}
