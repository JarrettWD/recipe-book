import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { canEdit, useAuth } from "../../lib/auth";
import type { Profile, RecipeRow } from "../../lib/types";
import { Sheet } from "../plan/Sheet";
import { WorldMap } from "./WorldMap";
import { Celebration } from "./Stamps";
import { countryByCode, flagOf } from "./countries";
import {
  addStamp, askOrigin, loadMembers, loadStamps, logCooked, memberColour, newMilestones, sourceName, stampDate,
  type Member, type Milestone, type Origin, type Stamp,
} from "./api";

/*
 * Where a recipe is from: the "From: Morocco 🇲🇦" badge on recipe pages, its sheet (map with a pin, a
 * checked fun fact, and who has a stamp for it), and "We made it!" (cook log, then "I tried it!").
 * - Owner/Editor: can fill in where it's from, find a fun fact, and stamp anyone.
 * - Kid: "I tried it!" for themselves only.
 * - Viewer: can look; no buttons.
 */

type RecipeBits = Pick<RecipeRow, "id" | "title"> & Partial<Origin>;
const originOf = (r: RecipeBits): Origin => ({
  origin_country: r.origin_country ?? null,
  origin_label: r.origin_label ?? null,
  origin_fact: r.origin_fact ?? null,
  origin_fact_source: r.origin_fact_source ?? null,
});

export function OriginBadge({ recipe, className = "" }: { recipe: RecipeBits; className?: string }) {
  const { profile } = useAuth();
  const [origin, setOrigin] = useState(() => originOf(recipe));
  const [open, setOpen] = useState(false);
  const country = countryByCode(origin.origin_country);
  if (!country && !canEdit(profile)) return null;
  const label = origin.origin_label || country?.name;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        aria-label={country ? `From ${label}: map and fun fact` : `Where is ${recipe.title} from?`}
        className={`tap inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-[#1E6FA8]/25 bg-[#EAF5FB] px-3.5 text-base font-semibold tracking-normal text-[#155A8A] normal-case hover:bg-[#D7EDF7] ${className}`}>
        {country ? (
          <>
            <span className="pointer-events-none">From: {label}</span>
            <span aria-hidden className="pointer-events-none text-xl leading-none">{flagOf(country.code)}</span>
          </>
        ) : (
          <span className="pointer-events-none">🌍 Where's it from?</span>
        )}
      </button>
      {open && <OriginSheet recipe={{ ...recipe, ...origin }} onClose={() => setOpen(false)} onOrigin={setOrigin} />}
    </>
  );
}

/** "🎉 We made it!": logs the cook, then asks who tried it (for their passport stamp). */
export function WeMadeItButton({ recipe, className = "" }: { recipe: RecipeBits; className?: string }) {
  const { profile } = useAuth();
  const [open, setOpen] = useState<{ note: string | null } | null>(null);
  const [origin, setOrigin] = useState(() => originOf(recipe));
  if (!profile || profile.role === "viewer") return null;
  async function made() {
    const { error } = await logCooked(recipe.id, profile!.id);
    setOpen({ note: error ? `It wasn't added to the cook log (${error.message}), but you can still stamp passports.` : null });
  }
  return (
    <>
      <button type="button" onClick={() => void made()} className={`tap inline-flex h-14 items-center justify-center gap-2 rounded-full bg-[#E0218A] px-6 text-lg font-semibold text-white hover:bg-[#C2185B] ${className}`}>
        🎉 We made it!
      </button>
      {open && <OriginSheet recipe={{ ...recipe, ...origin }} made note={open.note} onClose={() => setOpen(null)} onOrigin={setOrigin} />}
    </>
  );
}

export function OriginSheet({ recipe, made = false, note, onClose, onOrigin }: {
  recipe: RecipeBits;
  /** Opened from "We made it!" */
  made?: boolean;
  note?: string | null;
  onClose: () => void;
  onOrigin?: (o: Origin) => void;
}) {
  const { profile } = useAuth();
  const editor = canEdit(profile);
  const [origin, setOrigin] = useState(() => originOf(recipe));
  const [busy, setBusy] = useState<"fill" | "fact" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const country = countryByCode(origin.origin_country);
  const label = origin.origin_label || country?.name || "";

  async function ask(mode: "fill" | "fact") {
    setBusy(mode);
    setError(null);
    const res = await askOrigin(recipe.id, mode);
    setBusy(null);
    if (res.error) return setError(res.error);
    setOrigin(res.origin!);
    onOrigin?.(res.origin!);
  }

  const heading = made ? `🎉 You made ${recipe.title}!` : country ? `From ${label} ${flagOf(country.code)}` : `Where's ${recipe.title} from?`;
  const tried = country && profile && <TriedList country={country.code} recipeId={recipe.id} me={profile} />;

  return (
    <Sheet heading={heading} onClose={onClose}>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {note && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">{note}</p>}
        {made && country && <p className="text-lg">Nice cooking! Everyone who tried it gets a {country.name} stamp {flagOf(country.code)} in their passport.</p>}
        {made && tried}

        {country ? (
          <>
            <figure>
              <WorldMap pin={country.code} zoom label={`Map with a pin on ${country.name}`} />
              <figcaption className="mt-2 text-center text-lg font-semibold">
                📍 {label}
                {label !== country.name && <span className="font-normal text-ink-soft"> · {country.name}</span>}
                <span className="font-normal text-ink-soft"> · {country.continent}</span>
              </figcaption>
            </figure>

            <section className="rounded-2xl border-2 border-[#FFD23F] bg-[#FFF8DC] p-4">
              <h3 className="font-display text-xl font-semibold">💡 Fun fact</h3>
              {origin.origin_fact ? (
                <>
                  <p className="mt-1 text-lg leading-relaxed">{origin.origin_fact}</p>
                  {origin.origin_fact_source && (
                    <p className="mt-2 text-sm text-ink-soft">
                      Checked on{" "}
                      <a href={origin.origin_fact_source} target="_blank" rel="noreferrer" className="font-semibold underline">
                        {sourceName(origin.origin_fact_source)}
                      </a>
                    </p>
                  )}
                </>
              ) : editor ? (
                <>
                  <p className="mt-1 text-ink-soft">No fun fact yet. Moose looks one up and checks it on Wikipedia or Britannica.</p>
                  <button type="button" className="btn-primary mt-3 h-14 w-full text-lg sm:w-auto sm:px-6" disabled={busy !== null} onClick={() => void ask("fact")}>
                    {busy === "fact" ? "Looking it up… (about 20 seconds)" : "💡 Find a fun fact"}
                  </button>
                </>
              ) : (
                <p className="mt-1 text-ink-soft">No fun fact yet.</p>
              )}
            </section>
          </>
        ) : editor ? (
          <section className="rounded-2xl border-2 border-dashed border-rule p-4 text-center">
            <p className="text-lg">We don't know where this dish is from yet.</p>
            <button type="button" className="btn-primary mt-3 h-14 w-full text-lg sm:w-auto sm:px-6" disabled={busy !== null} onClick={() => void ask("fill")}>
              {busy === "fill" ? "Finding out… (about 20 seconds)" : "🌍 Find out where it's from"}
            </button>
            <p className="mt-2 text-sm text-ink-soft">Or choose it yourself on the Edit page.</p>
          </section>
        ) : (
          <p className="text-lg text-ink-soft">Nobody has said where this dish is from yet, so it can't give a stamp. A grown-up can add it.</p>
        )}

        {error && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
        {!made && tried}
        {editor && (
          <Link to={`/recipe/${recipe.id}/edit`} className="tap inline-flex items-center px-1 font-semibold text-accent underline">
            Change where it's from
          </Link>
        )}
      </div>
    </Sheet>
  );
}

/** Each family-list name, with their stamp for this country or an "I tried it!" button. */
export function TriedList({ country, recipeId, me }: { country: string; recipeId: string | null; me: Profile }) {
  const editor = canEdit(me);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [stamps, setStamps] = useState<Stamp[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [party, setParty] = useState<{ name: string; day: string; reached: Milestone[] } | null>(null);

  const load = useCallback(async () => {
    const [m, s] = await Promise.all([loadMembers(), loadStamps()]);
    if (m.error || s.error) return setError((m.error ?? s.error)!.message);
    setMembers(m.members);
    setStamps(s.stamps);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function tried(m: Member) {
    setBusy(m.id);
    setError(null);
    const before = stamps.filter((s) => s.member_id === m.id).map((s) => s.country);
    const { stamp, error } = await addStamp(m.id, country, recipeId);
    setBusy(null);
    if (error || !stamp) return setError(`Couldn't stamp ${m.display_name}'s passport: ${error?.message ?? "unknown error"}`);
    setStamps((cur) => [...cur, stamp]);
    setParty({ name: m.display_name, day: stamp.tried_on, reached: newMilestones(before, [...before, country]) });
  }

  const place = countryByCode(country)?.name ?? country;
  return (
    <section aria-labelledby="tried-heading">
      <h3 id="tried-heading" className="font-display text-xl font-semibold">🛂 Who's tried it?</h3>
      {!members && !error && <p className="mt-2 text-ink-soft" role="status">Loading…</p>}
      {members && members.length === 0 && <p className="mt-2 text-ink-soft">Add the family's names on the People page first.</p>}
      <ul className="mt-2 space-y-2">
        {members?.map((m) => {
          const has = stamps.find((s) => s.member_id === m.id && s.country === country);
          const mayStamp = editor || (me.role === "kid" && m.profile_id === me.id);
          return (
            <li key={m.id} className="flex min-h-16 items-center gap-3 rounded-2xl border border-rule bg-white/70 px-3 py-2">
              <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full font-display text-xl font-bold text-white" style={{ background: memberColour(members, m.id) }}>
                {m.display_name.slice(0, 1)}
              </span>
              <span className="min-w-0 flex-1 truncate text-lg font-semibold">{m.display_name}</span>
              {has ? (
                <span className="text-right font-semibold text-[#2B8A3E]">✓ Stamped <span className="block text-sm font-normal text-ink-soft sm:inline">{stampDate(has.tried_on)}</span></span>
              ) : mayStamp ? (
                <button type="button" disabled={busy !== null} onClick={() => void tried(m)}
                  aria-label={m.profile_id === me.id ? `I tried it! Stamp my passport for ${place}` : `${m.display_name} tried it: stamp their passport for ${place}`}
                  className="tap h-14 shrink-0 rounded-full bg-[#1E6FA8] px-5 text-lg font-semibold text-white hover:bg-[#155A8A]">
                  {busy === m.id ? "Stamping…" : m.profile_id === me.id || !editor ? "I tried it!" : "Tried it!"}
                </button>
              ) : (
                <span className="text-ink-soft">Not yet</span>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
      {party && <Celebration name={party.name} country={country} day={party.day} reached={party.reached} onClose={() => setParty(null)} />}
    </section>
  );
}
