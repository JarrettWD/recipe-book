import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { isAuthApiError, isAuthSessionMissingError, type Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { Profile } from "./types";

/*
 * Who's signed in. Coming back to the app (phone unlocked, other app closed) checks again, often before
 * the signal is back. Those checks may fail or be slow, and that must never close what's on screen: an
 * open edit or import would be lost. So:
 * - Only a real answer changes anything: signed out, or (asked twice) not linked to the book.
 * - No answer: keep the person signed in as they were, show "Reconnecting…", and quietly try again,
 *   straight away when the phone says it's back online.
 */

interface AuthState {
  /** Nothing known yet: the app's first moments, or a new person signing in */
  loading: boolean;
  session: Session | null;
  profile: Profile | null;
  /** Can't reach the book right now; trying again by itself */
  reconnecting: boolean;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/** Waits between tries (the last one repeats), and how long each try gets (longer on a slow connection). */
const RETRY_MS = [1000, 2000, 4000, 8000, 15000, 30000];
const TRY_MS = [10000, 20000, 30000];
/** A try that takes this long shows "Reconnecting…" */
const SLOW_MS = 4000;
const at = (list: number[], i: number) => list[Math.min(i, list.length - 1)];

type Answer =
  | { kind: "profile"; session: Session; profile: Profile }
  | { kind: "notLinked"; session: Session }
  | { kind: "signedOut" }
  | { kind: "noAnswer" };

async function ask(tryMs: number): Promise<Answer> {
  // First make sure the sign-in itself is good: with a lapsed one, the database answers "no such
  // person" instead of an error, which looks just like a login that isn't linked to the book.
  const { data, error } = await supabase.auth.getSession();
  if (!data.session) {
    const refused = !error || isAuthSessionMissingError(error) || (isAuthApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429);
    return { kind: refused ? "signedOut" : "noAnswer" };
  }
  const session = data.session;
  const res = await supabase.from("profiles").select("*").eq("id", session.user.id).abortSignal(AbortSignal.timeout(tryMs)).maybeSingle();
  if (res.error) return { kind: "noAnswer" };
  return res.data ? { kind: "profile", session, profile: res.data as Profile } : { kind: "notLinked", session };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [reconnecting, setReconnecting] = useState(false);
  /** Whose profile is on screen */
  const known = useRef<string | null>(null);
  /** Only the newest check counts */
  const newest = useRef(0);
  const wake = useRef<(() => void) | null>(null);

  const clear = useCallback(() => {
    newest.current++;
    wake.current?.();
    known.current = null;
    setSession(null);
    setProfile(null);
    setLoading(false);
    setReconnecting(false);
  }, []);

  /** Asks until there's a real answer. */
  const check = useCallback(async () => {
    const mine = ++newest.current;
    wake.current?.(); // an older check that's waiting can stop
    const pause = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = window.setTimeout(resolve, ms);
        wake.current = () => (window.clearTimeout(t), resolve());
      });
    const slow = window.setTimeout(() => mine === newest.current && setReconnecting(true), SLOW_MS);
    let sure = false;
    for (let tries = 0; mine === newest.current; tries++) {
      const a = await ask(at(TRY_MS, tries)).catch((): Answer => ({ kind: "noAnswer" }));
      if (mine !== newest.current) break;
      if (a.kind === "noAnswer") {
        setReconnecting(true);
        await pause(at(RETRY_MS, tries));
        continue;
      }
      if (a.kind === "notLinked" && known.current === a.session.user.id && !sure) {
        sure = true; // they were in the book a moment ago: ask once more before closing anything
        await pause(RETRY_MS[0]);
        continue;
      }
      if (a.kind === "signedOut") {
        clear();
        break;
      }
      setSession(a.session);
      if (a.kind === "profile") {
        known.current = a.session.user.id;
        // Nothing changed: keep the same object, so screens don't reload for nothing.
        setProfile((p) => (JSON.stringify(p) === JSON.stringify(a.profile) ? p : a.profile));
      } else {
        known.current = null;
        setProfile(null);
      }
      setLoading(false);
      setReconnecting(false);
      break;
    }
    window.clearTimeout(slow);
  }, [clear]);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "SIGNED_OUT") return clear();
      if (s) {
        // Someone else signing in: nothing of the last person's may show.
        if (known.current !== s.user.id) {
          known.current = null;
          setProfile(null);
          setLoading(true);
        }
        setSession(s);
      }
      // (No session but not signed out either: the sign-in couldn't be renewed yet. `check` finds out.)
      // Deferred, so we don't call Supabase inside its own auth callback.
      window.setTimeout(() => void check(), 0);
    });
    // At the start too: with a lapsed sign-in and no signal, the first event can take a long time.
    void check();
    const online = () => void check();
    // Back on screen while waiting to try again: try now.
    const visible = () => document.visibilityState === "visible" && wake.current?.();
    window.addEventListener("online", online);
    window.addEventListener("offline", online); // shows "Reconnecting…" until there's an answer
    document.addEventListener("visibilitychange", visible);
    return () => {
      newest.current++;
      wake.current?.();
      sub.subscription.unsubscribe();
      window.removeEventListener("online", online);
      window.removeEventListener("offline", online);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [check, clear]);

  return (
    <AuthContext.Provider value={{ loading, session, profile, reconnecting, refreshProfile: check }}>
      {children}
      {reconnecting && (
        <div role="status" className="reconnecting pointer-events-none fixed inset-x-0 top-[max(0.5rem,env(safe-area-inset-top))] z-[60] flex justify-center px-3 print:hidden">
          <p className="flex items-center gap-2.5 rounded-full bg-ink px-4 py-2 font-semibold text-paper shadow-lg">
            <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-paper border-t-transparent motion-reduce:animate-none" />
            Reconnecting…
          </p>
        </div>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

/** Owner or editor: add, edit, rate anyone, Dungeon. */
export function canEdit(p: Profile | null) {
  return p?.role === "owner" || p?.role === "editor";
}

/** The People screen. */
export const isOwner = (p: Profile | null) => p?.role === "owner";

/** Parents: read-only (no rating, wheel veto or editing). Cook mode and timers still work. */
export const isViewer = (p: Profile | null) => p?.role === "viewer";

export const ROLE_NAMES: Record<Profile["role"], string> = {
  owner: "Owner",
  editor: "Editor",
  kid: "Kid",
  viewer: "Viewer",
};
