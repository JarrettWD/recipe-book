import { useCallback, useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { Profile } from "../../lib/types";
import { planMeal } from "../plan/api";
import { DayChooser } from "../plan/Sheet";
import { addDays, dayLabel, iso, weekDays, weekFrom } from "../plan/week";
import { countryByCode, flagOf } from "../passport/countries";
import { WEEKNIGHT_STYLE, WeeknightBadges } from "../../components/Weeknight";
import { QUICK_MAX_MINUTES } from "../../lib/weeknight";

/*
 * "Try something new": 3 recipes from well-known recipe sites, picked by Claude (with web search) for what the
 * family loves (recipe-ideas Edge Function). The last sets stay here until there are new ones.
 * - Owner/Editor: Add to book (the link importer), Add to this week (a typed dish on a day), Not for us, Open.
 * - Kid: Not for us and Open recipe (and they can search, within the household's daily limit).
 * - Viewer: not here.
 * From a recipe's "Suggest sides", ?dish=Garlic+Green+Beans looks for recipes for that dish.
 * From the passport's "Where should we go next?", ?country=PE looks for dishes from that country.
 */

type Idea = { title: string; url: string; site: string; why: string; image: string | null; minutes?: number | null; weeknight_tags?: string[]; /** Missing on ideas saved before this existed: those count as not checked */ checked?: boolean };
type IdeaSet = { id: string; created_at: string; based_on: "ratings" | "tastes"; items: Idea[] };

export function Component() {
  const { profile } = useAuth();
  if (!profile || profile.role === "viewer") return <Navigate to="/book" replace />;
  return <Ideas me={profile} />;
}

const tz = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

function Ideas({ me }: { me: Profile }) {
  const editor = canEdit(me);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const place = countryByCode(params.get("country"));
  const dish = (params.get("dish") ?? "").trim().slice(0, 80);
  const [sets, setSets] = useState<IdeaSet[] | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [left, setLeft] = useState<{ used: number; limit: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState<number | null>(null); // when it started
  const [seconds, setSeconds] = useState(0);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const [placing, setPlacing] = useState<Idea | null>(null);
  const [planned, setPlanned] = useState<Record<string, string>>({}); // url -> day
  const [week, setWeek] = useState<Record<string, { title: string }[]>>({});
  /** "⚡ Quick weeknight": only recipes ready in 30 minutes or less */
  const [quick, setQuick] = useState(false);

  const load = useCallback(async () => {
    const [s, d, l] = await Promise.all([
      supabase.from("recipe_ideas").select("id, created_at, based_on, items").order("created_at", { ascending: false }).limit(10),
      supabase.from("idea_dismissals").select("url"),
      supabase.rpc("ideas_left", { p_day: iso(new Date()) }),
    ]);
    if (s.error || d.error) return setError((s.error ?? d.error)!.message);
    setSets((s.data ?? []) as IdeaSet[]);
    setDismissed(new Set((d.data ?? []).map((x: { url: string }) => x.url)));
    const row = (l.data as { used: number; daily_limit: number }[] | null)?.[0];
    if (row) setLeft({ used: row.used, limit: row.daily_limit });
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (searching === null) return;
    const t = window.setInterval(() => setSeconds(Math.floor((Date.now() - searching) / 1000)), 1000);
    return () => window.clearInterval(t);
  }, [searching]);

  const say = (msg: string, undo?: () => void) => {
    setToast({ msg, undo });
    window.setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 6000);
  };

  async function search() {
    setError(null);
    setSeconds(0);
    setSearching(Date.now());
    const { data, error } = await supabase.functions.invoke<{ set: IdeaSet; used: number; limit: number }>("recipe-ideas", { body: { tz: tz(), country: place?.code, quick, dish: dish || undefined } });
    setSearching(null);
    if (error) {
      let message = error.message;
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") {
        try {
          message = (await ctx.json()).error ?? message;
        } catch {
          /* keep the default */
        }
      }
      setError(message);
      void load();
      return;
    }
    if (data) {
      setSets((cur) => [data.set, ...(cur ?? [])].slice(0, 10));
      setLeft({ used: data.used, limit: data.limit });
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function notForUs(idea: Idea) {
    setDismissed((cur) => new Set(cur).add(idea.url));
    const res = await supabase.from("idea_dismissals").insert({ url: idea.url, title: idea.title.slice(0, 200), household_id: me.household_id, dismissed_by: me.id });
    if (res.error && res.error.code !== "23505") {
      setDismissed((cur) => {
        const n = new Set(cur);
        n.delete(idea.url);
        return n;
      });
      return say(`Couldn't save that: ${res.error.message}`);
    }
    say(
      `Got it, we won't suggest ${idea.title} again.`,
      editor
        ? async () => {
            await supabase.from("idea_dismissals").delete().eq("url", idea.url);
            setDismissed((cur) => {
              const n = new Set(cur);
              n.delete(idea.url);
              return n;
            });
            setToast(null);
          }
        : undefined,
    );
  }

  async function openDays(idea: Idea) {
    const monday = weekFrom(null);
    const { data } = await supabase.from("meal_plan").select("day, title").eq("slot", "dinner").gte("day", monday).lte("day", addDays(monday, 6)).order("position");
    const byDay: Record<string, { title: string }[]> = {};
    for (const r of (data ?? []) as { day: string; title: string }[]) (byDay[r.day] ??= []).push(r);
    setWeek(byDay);
    setPlacing(idea);
  }
  async function addToDay(idea: Idea, day: string) {
    setPlacing(null);
    const res = await planMeal(me, day, { title: idea.title });
    if (res.error) return say(`Couldn't add it: ${res.error.message}`);
    setPlanned((p) => ({ ...p, [idea.url]: day }));
    say(`${idea.title} is on ${dayLabel(day, "long")}.`);
  }

  const latest = sets?.[0];
  const latestShown = useMemo(() => (latest?.items ?? []).filter((i) => !dismissed.has(i.url)), [latest, dismissed]);
  const earlier = useMemo(() => {
    const seen = new Set(latest?.items.map((i) => i.url));
    const out: Idea[] = [];
    for (const s of sets?.slice(1) ?? []) for (const i of s.items) if (!dismissed.has(i.url) && !seen.has(i.url)) (seen.add(i.url), out.push(i));
    return out;
  }, [sets, latest, dismissed]);
  const remaining = left ? Math.max(left.limit - left.used, 0) : null;

  const card = (idea: Idea) => (
    <IdeaCard key={idea.url} idea={idea} editor={editor} plannedOn={planned[idea.url]}
      onBook={() => navigate(`/import?url=${encodeURIComponent(idea.url)}`)}
      onWeek={() => void openDays(idea)}
      onNo={() => void notForUs(idea)} />
  );

  return (
    <div className="mx-auto w-full max-w-5xl px-3 py-4 sm:px-6 sm:py-6">
      <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/plan"))} className="tap -ml-1 inline-flex items-center px-1 font-semibold text-accent">
        ‹ Back
      </button>
      <h2 className="mt-1 font-display text-3xl font-semibold sm:text-4xl">✨ Try something new</h2>
      <p className="mt-1 text-lg text-ink-soft">
        Three new recipes from well-known recipe sites, picked for what your family loves. Nothing from the book or the Dungeon, and nothing anyone won't eat.
      </p>

      {dish && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border-2 border-[#7A5A3A]/40 bg-[#FFF3C4] p-3">
          <p className="min-w-0 flex-1 text-lg">🔎 Looking for recipes for <strong>{dish}</strong>. Tap the button to search.</p>
          <button type="button" onClick={() => setParams({}, { replace: true })} className="tap h-12 rounded-full border-2 border-ink/15 bg-white px-4 font-semibold hover:bg-paper-deep">
            Any dish
          </button>
        </div>
      )}
      {place && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border-2 border-[#FFD23F] bg-[#FFF8DC] p-3">
          <p className="min-w-0 flex-1 text-lg">
            ✈️ Looking for dishes from <strong>{place.name} <span aria-hidden>{flagOf(place.code)}</span></strong>, for your passports.
          </p>
          <button type="button" onClick={() => setParams({}, { replace: true })} className="tap h-12 rounded-full border-2 border-ink/15 bg-white px-4 font-semibold hover:bg-paper-deep">
            Any country
          </button>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" aria-pressed={quick} disabled={searching !== null} onClick={() => setQuick((v) => !v)}
          className={`tap inline-flex h-14 w-full items-center justify-center gap-2 rounded-full border-2 px-5 text-lg font-bold sm:w-auto ${
            quick ? WEEKNIGHT_STYLE.quick : "border-rule bg-white/70 hover:bg-paper-deep"
          }`}>
          <span aria-hidden>{quick ? "✓" : "⚡"}</span> Quick weeknight <span className="font-normal">({QUICK_MAX_MINUTES} min or less)</span>
        </button>
        <button type="button" className="btn-primary h-14 w-full px-6 text-lg sm:w-auto" disabled={searching !== null || remaining === 0} onClick={() => void search()}>
          {searching !== null ? "Searching…" : `✨ Find 3 ${quick ? "quick " : latest && !place && !dish ? "more " : dish ? "" : "new "}recipes${place ? ` from ${place.name}` : ""}`}
        </button>
        {left && (
          <p className="text-ink-soft" aria-live="polite">
            {remaining === 0 ? `All ${left.limit} searches used today. More tomorrow!` : `${remaining} of ${left.limit} searches left today (for the whole family).`}
          </p>
        )}
      </div>

      {searching !== null && (
        <div role="status" className="mt-4 flex items-center gap-3 rounded-2xl bg-ink p-4 text-paper">
          <span aria-hidden className="size-6 shrink-0 animate-spin rounded-full border-[3px] border-paper border-t-transparent" />
          <p>
            <strong>Searching recipe sites…</strong> This usually takes 30–90 seconds. <span className="tabular-nums text-paper/75">{seconds} s</span>
          </p>
        </div>
      )}
      {error && <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}

      {!sets && !error && <p className="mt-6 text-ink-soft" role="status">Loading…</p>}
      {sets && !latest && searching === null && (
        <p className="mt-6 rounded-2xl border-2 border-dashed border-rule p-6 text-center text-lg text-ink-soft">No ideas yet: tap the button to find some!</p>
      )}

      {latest && (
        <>
          {latest.based_on === "tastes" && (
            <p className="mt-4 rounded-xl bg-[#FDF3DC] p-3 text-[#7A4E08]">
              <strong>Psst!</strong> Fewer than 3 recipes have 4 stars or more yet, so these are based on everyone's taste profiles. Rate the recipes you love and the ideas will get even better. ⭐
            </p>
          )}
          {latestShown.length ? (
            <ul className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">{latestShown.map(card)}</ul>
          ) : (
            <p className="mt-4 text-ink-soft">You've gone through this set. Tap “Find 3 more” for new ones.</p>
          )}
        </>
      )}

      {earlier.length > 0 && (
        <details className="mt-6 rounded-2xl border border-rule bg-white/40">
          <summary className="tap flex cursor-pointer items-center px-4 text-lg font-semibold">Earlier ideas ({earlier.length})</summary>
          <ul className="grid gap-4 p-3 md:grid-cols-2 lg:grid-cols-3">{earlier.map(card)}</ul>
        </details>
      )}

      {placing && (
        <DayChooser heading={`Which day for ${placing.title}?`} days={weekDays(weekFrom(null))} plan={week}
          onPick={(day) => void addToDay(placing, day)} onClose={() => setPlacing(null)} />
      )}
      {toast && (
        <div role="status" className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center gap-3 rounded-xl bg-ink px-4 py-2 text-paper shadow-lg">
          <p className="min-w-0 flex-1 py-1">{toast.msg}</p>
          {toast.undo && <button type="button" className="tap shrink-0 rounded-lg px-3 font-semibold underline" onClick={toast.undo}>Undo</button>}
        </div>
      )}
    </div>
  );
}

function IdeaCard({ idea, editor, plannedOn, onBook, onWeek, onNo }: {
  idea: Idea;
  editor: boolean;
  plannedOn?: string;
  onBook: () => void;
  onWeek: () => void;
  onNo: () => void;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border border-rule bg-white/70">
      {idea.image && !broken ? (
        <img src={idea.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="aspect-[4/3] w-full bg-paper-deep object-cover" />
      ) : (
        <div aria-hidden className="grid aspect-[4/3] w-full place-items-center bg-paper-deep text-6xl">🍽️</div>
      )}
      <div className="flex flex-1 flex-col p-4">
        <h3 className="font-display text-2xl leading-tight font-semibold">{idea.title}</h3>
        <p className="mt-0.5 text-sm font-semibold tracking-wide text-ink-soft uppercase">
          {idea.site}{idea.minutes ? <span className="normal-case"> · ⏱ {idea.minutes} min</span> : null}
        </p>
        <WeeknightBadges tags={idea.weeknight_tags} className="mt-2" />
        <p className="mt-2 flex-1 text-lg leading-snug">{idea.why}</p>
        {idea.checked !== true && (
          <p className="mt-3 rounded-xl border-2 border-[#B45309] bg-[#FEF3C7] p-2.5 text-base font-semibold text-[#6B3206]">
            <span aria-hidden>⚠</span> Couldn't fully check ingredients — check before cooking
          </p>
        )}
        <div className="mt-3 grid gap-2">
          {editor && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-primary h-14 px-2 text-base" onClick={onBook}>📖 Add to book</button>
              <button type="button" className="btn-ghost h-14 px-2 text-base" onClick={onWeek} disabled={!!plannedOn}>
                {plannedOn ? `✓ ${dayLabel(plannedOn)}` : "📅 Add to this week"}
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <a href={idea.url} target="_blank" rel="noopener noreferrer" className="btn-ghost flex h-12 items-center justify-center px-2 text-base">Open recipe ↗</a>
            <button type="button" className="btn-ghost h-12 px-2 text-base" onClick={onNo}>👎 Not for us</button>
          </div>
        </div>
      </div>
    </li>
  );
}
