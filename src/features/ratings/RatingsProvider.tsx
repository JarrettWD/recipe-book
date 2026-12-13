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
  /** Owners/editors rate anyone; a kid only the family-list name linked to their login; viewers nobody.
   *  (The database enforces the same rules.) */
  canRateMember(memberId: string): boolean;
  ratingsFor(recipeId: string): Record<string, Rating>;
  /** Taste profiles by family member id. Empty for viewers (they can't see them) or before the SQL ran. */
  tastes: Record<string, TasteProfile>;
  /** False for viewers: no "Who'll like this?" or allergy warnings */
  canSeeTastes: boolean;
  /** Kids: the recipes they've asked for ("Request this!"), and asking / taking it back. */
  requested: Set<string>;
  toggleRequest(recipeId: string): Promise<void>;
  save(recipeId: string, memberId: string, stars: number, comment: string | null): Promise<boolean>;
  remove(recipeId: string, memberId: string): Promise<boolean>;
}

const RatingsContext = createContext<RatingsState | null>(null);
const NONE: Record<string, Rating> = {};

/**
 * Loads the family and every rating once, then keeps them in memory. Saving updates the screen
 * straight away and puts it back if Supabase refuses.
 */
export function RatingsProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const [status, setStatus] = useState<RatingsState["status"]>("loading");
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [byRecipe, setByRecipe] = useState<RatingsByRecipe>({});
  const [tastes, setTastes] = useState<Record<string, TasteProfile>>({});
  const [requested, setRequested] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  // The latest ratings, for rolling back without depending on a stale render.
  const latest = useRef(byRecipe);
  latest.current = byRecipe;

  useEffect(() => {
    let live = true;
    (async () => {
      const [m, r, t] = await Promise.all([
        supabase.from("family_members").select("id, display_name, is_kid, sort_order, profile_id").order("sort_order"),
        supabase.from("ratings").select("recipe_id, member_id, stars, comment"),
        supabase.from("taste_profiles").select("member_id, loves, dislikes, wont_eat, allergies, note"),
      ]);
      // Taste profiles are extra: the book works without them.
      if (t.error) console.warn("Taste profiles unavailable:", t.error.message);
      if (live) setTastes(Object.fromEntries(((t.data ?? []) as TasteProfile[]).map((p) => [p.member_id, p])));
      if (!live) return;
      if (m.error || r.error) {
        console.warn("Family ratings unavailable:", (m.error ?? r.error)!.message);
        setStatus("unavailable");
        return;
      }
      const map: RatingsByRecipe = {};
      for (const row of (r.data ?? []) as Rating[]) (map[row.recipe_id] ??= {})[row.member_id] = row;
      setMembers((m.data ?? []) as FamilyMember[]);
      setByRecipe(map);
      setStatus("ready");
    })();
    return () => {
      live = false;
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
    async (recipeId) => {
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
        : await supabase.from("meal_requests").insert({ recipe_id: recipeId, requested_by: profile.id, household_id: profile.household_id });
      if (error) {
        flip(had);
        showError(`Couldn't ${had ? "take back" : "send"} that request: ${error.message}`);
      }
    },
    [profile, requested, showError],
  );

  const value = useMemo<RatingsState>(
    () => ({
      status,
      members,
      canRateMember: (memberId) => {
        if (status !== "ready" || !profile) return false;
        if (canEdit(profile)) return true;
        if (profile.role === "kid") return members.some((m) => m.id === memberId && m.profile_id === profile.id);
        return false;
      },
      ratingsFor: (id) => byRecipe[id] ?? NONE,
      tastes,
      canSeeTastes: !!profile && profile.role !== "viewer" && status === "ready",
      requested,
      toggleRequest,
      save,
      remove,
    }),
    [status, members, profile, byRecipe, tastes, requested, toggleRequest, save, remove],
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
