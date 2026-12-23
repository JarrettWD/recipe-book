import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { FamilyMember, Rating } from "../../lib/types";
import type { TasteProfile } from "../tastes/match";

/** recipeId -> memberId -> rating */
type RatingsByRecipe = Record<string, Record<string, Rating>>;

interface RatingsState {
  /** "unavailable": the ratings tables aren't there (or couldn't be read); the book works without them. */
  status: "loading" | "ready" | "unavailable";
  members: FamilyMember[];
  /** The family list for the taste and allergy check (there even when the ratings couldn't be read) */
  family: FamilyMember[];
  /** Owners/editors rate anyone; a kid only the family-list name linked to their login; viewers nobody.
   *  (The database enforces the same rules.) */
  canRateMember(memberId: string): boolean;
  ratingsFor(recipeId: string): Record<string, Rating>;
  /** Taste profiles by family member id. Empty for viewers (they can't see them) or before the SQL ran. */
  tastes: Record<string, TasteProfile>;
  /** The allergy check. "failed" must always be shown ("Allergy check unavailable"), never hidden;
   *  it keeps retrying by itself. "hidden": viewers, who can't see taste profiles. */
  tastesStatus: "hidden" | "loading" | "ready" | "failed";
  /** Taste profiles are loaded and this person may see them */
  canSeeTastes: boolean;
  /** Kids: the recipes they've asked for ("Request this!"), and asking / taking it back. */
  requested: Set<string>;
  /** `day`: the night they'd like, when asking (none: any night) */
  toggleRequest(recipeId: string, day?: string | null): Promise<void>;
  save(recipeId: string, memberId: string, stars: number, comment: string | null): Promise<boolean>;
  remove(recipeId: string, memberId: string): Promise<boolean>;
}

const RatingsContext = createContext<RatingsState | null>(null);
const NONE: Record<string, Rating> = {};
/** How long to wait before trying again after a failed load (the last one repeats). */
const RETRY_MS = [3000, 10000, 30000, 60000];
const GIVE_UP_MS = 20000;

/**
 * Loads the family and every rating once, then keeps them in memory. Saving updates the screen
 * straight away and puts it back if Supabase refuses. If loading fails (no signal), it quietly tries
 * again, and straight away when the phone is back online or the app is reopened.
 */
export function RatingsProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const [status, setStatus] = useState<RatingsState["status"]>("loading");
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [byRecipe, setByRecipe] = useState<RatingsByRecipe>({});
  const [tastes, setTastes] = useState<Record<string, TasteProfile>>({});
  const [tastesLoad, setTastesLoad] = useState<"loading" | "ready" | "failed">("loading");
  const [requested, setRequested] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  // The latest ratings, for rolling back without depending on a stale render.
  const latest = useRef(byRecipe);
  latest.current = byRecipe;

  useEffect(() => {
    let live = true;
    let busy = false;
    let done = false;
    let tries = 0;
    let timer: number | undefined;
    // What's already loaded isn't loaded again (a retry mustn't undo a rating given meanwhile).
    let haveRatings = false;
    let haveTastes = false;
    async function load() {
      if (busy || done) return;
      busy = true;
      window.clearTimeout(timer);
      const signal = () => AbortSignal.timeout(GIVE_UP_MS);
      const [m, r, t] = await Promise.all([
        supabase.from("family_members").select("id, display_name, is_kid, sort_order, profile_id").order("sort_order").abortSignal(signal()),
        supabase.from("ratings").select("recipe_id, member_id, stars, comment").abortSignal(signal()),
        supabase.from("taste_profiles").select("member_id, loves, dislikes, wont_eat, allergies, note").abortSignal(signal()),
      ]);
      busy = false;
      if (!live) return;
      const people = (m.data ?? []) as FamilyMember[];
      // A lapsed sign-in gets empty lists, not errors. Every book has a family, so nobody at all means
      // the answer can't be trusted: "no allergies" must never come from a failed load.
      const noFamily = m.error?.message ?? (people.length === 0 ? "the family list came back empty" : null);
      if (!noFamily) setMembers(people);

      const tastesProblem = noFamily ?? t.error?.message;
      if (!tastesProblem) {
        haveTastes = true;
        setTastes(Object.fromEntries(((t.data ?? []) as TasteProfile[]).map((p) => [p.member_id, p])));
        setTastesLoad("ready");
      } else if (!haveTastes) {
        console.warn("Taste profiles unavailable:", tastesProblem);
        setTastesLoad("failed");
      }

      const ratingsProblem = noFamily ?? r.error?.message;
      if (!ratingsProblem && !haveRatings) {
        haveRatings = true;
        const map: RatingsByRecipe = {};
        for (const row of (r.data ?? []) as Rating[]) (map[row.recipe_id] ??= {})[row.member_id] = row;
        setByRecipe(map);
        setStatus("ready");
      } else if (ratingsProblem && !haveRatings) {
        console.warn("Family ratings unavailable:", ratingsProblem);
        setStatus("unavailable");
      }

      done = haveTastes && haveRatings;
      if (!done) timer = window.setTimeout(() => void load(), RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
    }
    void load();
    const again = () => document.visibilityState === "visible" && void load();
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      live = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, []);

  // A kid's own meal requests (only kids make them).
  const isKid = profile?.role === "kid";
  useEffect(() => {
    if (!isKid) return;
    supabase
      .from("meal_requests")
      .select("recipe_id")
      .eq("requested_by", profile!.id)
      .then(({ data, error }) => {
        if (error) return console.warn("Meal requests unavailable:", error.message);
        setRequested(new Set((data ?? []).map((r) => r.recipe_id as string)));
      });
  }, [isKid, profile]);

  const showError = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  const put = (recipeId: string, memberId: string, rating: Rating | null) =>
    setByRecipe((prev) => {
      const forRecipe = { ...(prev[recipeId] ?? {}) };
      if (rating) forRecipe[memberId] = rating;
      else delete forRecipe[memberId];
      return { ...prev, [recipeId]: forRecipe };
    });

  const save = useCallback<RatingsState["save"]>(
    async (recipeId, memberId, stars, comment) => {
      const before = latest.current[recipeId]?.[memberId] ?? null;
      const rating: Rating = { recipe_id: recipeId, member_id: memberId, stars, comment: comment?.trim() || null };
      put(recipeId, memberId, rating);
      const { error } = await supabase.from("ratings").upsert(rating, { onConflict: "recipe_id,member_id" });
      if (error) {
        put(recipeId, memberId, before);
        showError(`Couldn't save that rating: ${error.message}`);
        return false;
      }
      return true;
    },
    [showError],
  );

  const remove = useCallback<RatingsState["remove"]>(
    async (recipeId, memberId) => {
      const before = latest.current[recipeId]?.[memberId] ?? null;
      put(recipeId, memberId, null);
      const { error } = await supabase.from("ratings").delete().eq("recipe_id", recipeId).eq("member_id", memberId);
      if (error) {
        put(recipeId, memberId, before);
        showError(`Couldn't remove that rating: ${error.message}`);
        return false;
      }
      return true;
    },
    [showError],
  );

  const toggleRequest = useCallback<RatingsState["toggleRequest"]>(
    async (recipeId, day = null) => {
      if (!profile) return;
      const had = requested.has(recipeId);
      const flip = (on: boolean) =>
        setRequested((s) => {
          const next = new Set(s);
          if (on) next.add(recipeId);
          else next.delete(recipeId);
          return next;
        });
      flip(!had);
      const { error } = had
        ? await supabase.from("meal_requests").delete().eq("recipe_id", recipeId).eq("requested_by", profile.id)
        : await supabase.from("meal_requests").insert({ recipe_id: recipeId, wanted_day: day, requested_by: profile.id, household_id: profile.household_id });
      if (error) {
        flip(had);
        showError(`Couldn't ${had ? "take back" : "send"} that request: ${error.message}`);
      }
    },
    [profile, requested, showError],
  );

  const tastesStatus: RatingsState["tastesStatus"] = !profile || profile.role === "viewer" ? "hidden" : tastesLoad;
  const value = useMemo<RatingsState>(
    () => ({
      status,
      members: status === "ready" ? members : [],
      family: members,
      canRateMember: (memberId) => {
        if (status !== "ready" || !profile) return false;
        if (canEdit(profile)) return true;
        if (profile.role === "kid") return members.some((m) => m.id === memberId && m.profile_id === profile.id);
        return false;
      },
      ratingsFor: (id) => byRecipe[id] ?? NONE,
      tastes,
      tastesStatus,
      canSeeTastes: tastesStatus === "ready",
      requested,
      toggleRequest,
      save,
      remove,
    }),
    [status, members, profile, byRecipe, tastes, tastesStatus, requested, toggleRequest, save, remove],
  );

  return (
    <RatingsContext.Provider value={value}>
      {children}
      {toast && (
        <div
          role="alert"
          className="fixed inset-x-3 bottom-[max(5.5rem,calc(env(safe-area-inset-bottom)+5rem))] z-50 mx-auto max-w-md rounded-xl bg-ink px-4 py-3 text-paper shadow-lg"
        >
          {toast}
        </div>
      )}
    </RatingsContext.Provider>
  );
}

export function useRatings(): RatingsState {
  const ctx = useContext(RatingsContext);
  if (!ctx) throw new Error("useRatings must be used inside RatingsProvider");
  return ctx;
}

/** Average stars of the members who have rated, or null when nobody has. */
export function familyAverage(ratings: Record<string, Rating>, members: FamilyMember[]): { avg: number; count: number } | null {
  const stars = members.map((m) => ratings[m.id]?.stars).filter((s): s is number => s != null);
  if (stars.length === 0) return null;
  return { avg: stars.reduce((a, b) => a + b, 0) / stars.length, count: stars.length };
}

/** Kid-approved: there is at least one kid, and every kid gave it 4 or 5 stars. */
export function isKidApproved(ratings: Record<string, Rating>, members: FamilyMember[]): boolean {
  const kids = members.filter((m) => m.is_kid);
  return kids.length > 0 && kids.every((k) => (ratings[k.id]?.stars ?? 0) >= 4);
}
