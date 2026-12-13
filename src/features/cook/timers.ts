import { useEffect, useState, useSyncExternalStore } from "react";

/*
 * Cook mode timers. Each timer keeps its END TIME (not a countdown), saved on this device, so it keeps
 * going while the app is closed, the phone is locked or another app is open, and is still there when
 * you come back. No database: timers belong to the phone that's in the kitchen.
 */

export interface Timer {
  id: string;
  recipeId: string;
  recipeTitle: string;
  /** Method step it came from; null for a "+ Timer" custom one */
  stepN: number | null;
  /** "Step 3 · simmer" or the custom name */
  label: string;
  /** Full length in ms (grows with +1 min) — decides whether a heads-up is due */
  totalMs: number;
  /** When it ends (ms since 1970). Ignored while paused. */
  endsAt: number;
  /** Set while paused: how much was left */
  pausedLeft: number | null;
  /** The 2-minute heads-up was shown (or isn't wanted) */
  warned: boolean;
}

const KEY = "cook-timers";
const HEADS_UP_KEY = "cook-heads-up";
export const HEADS_UP_MS = 2 * 60_000;
export const HEADS_UP_MIN_TOTAL = 20 * 60_000;

let timers: Timer[] = load();
const listeners = new Set<() => void>();

function load(): Timer[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function commit(next: Timer[]) {
  timers = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: works until the page closes */
  }
  listeners.forEach((l) => l());
}

// Another tab (or the same app opened twice) changed the timers.
window.addEventListener("storage", (e) => {
  if (e.key === KEY) {
    timers = load();
    listeners.forEach((l) => l());
  }
});

export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getTimers = () => timers;

export function useTimers(): Timer[] {
  return useSyncExternalStore(subscribe, () => timers);
}

/** Re-renders every quarter second while anything is counting, and straight away on return to the app. */
export function useNow(active: boolean): number {
  const [, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    document.addEventListener("visibilitychange", tick);
    const id = active ? window.setInterval(tick, 250) : undefined;
    return () => {
      document.removeEventListener("visibilitychange", tick);
      window.clearInterval(id);
    };
  }, [active]);
  // The real time at this render, so a timer started a moment ago shows its full length.
  return Date.now();
}

export const leftMs = (t: Timer, now: number) => (t.pausedLeft != null ? t.pausedLeft : t.endsAt - now);

export function startTimer(t: Omit<Timer, "id" | "endsAt" | "pausedLeft" | "warned" | "totalMs"> & { ms: number }) {
  const { ms, ...rest } = t;
  commit([
    ...timers,
    {
      ...rest,
      id: crypto.randomUUID?.() ?? String(Date.now() + Math.random()),
      totalMs: ms,
      endsAt: Date.now() + ms,
      pausedLeft: null,
      warned: !headsUpOn() || ms <= HEADS_UP_MIN_TOTAL,
    },
  ]);
}

const update = (id: string, f: (t: Timer) => Timer) => commit(timers.map((t) => (t.id === id ? f(t) : t)));

export function pauseTimer(id: string) {
  update(id, (t) => (t.pausedLeft != null ? t : { ...t, pausedLeft: Math.max(0, t.endsAt - Date.now()) }));
}
export function resumeTimer(id: string) {
  update(id, (t) => (t.pausedLeft == null ? t : { ...t, endsAt: Date.now() + t.pausedLeft, pausedLeft: null }));
}
export function addMinute(id: string) {
  update(id, (t) => {
    const left = Math.max(0, leftMs(t, Date.now())) + 60_000;
    const next = { ...t, totalMs: t.totalMs + 60_000 };
    // Back above two minutes: the heads-up can come again (when wanted and the timer is long).
    if (left > HEADS_UP_MS && headsUpOn() && next.totalMs > HEADS_UP_MIN_TOTAL) next.warned = false;
    return t.pausedLeft != null ? { ...next, pausedLeft: left } : { ...next, endsAt: Date.now() + left };
  });
}
export function markWarned(id: string) {
  update(id, (t) => ({ ...t, warned: true }));
}
export function removeTimer(id: string) {
  commit(timers.filter((t) => t.id !== id));
}

export function headsUpOn(): boolean {
  try {
    return localStorage.getItem(HEADS_UP_KEY) !== "off";
  } catch {
    return true;
  }
}
export function setHeadsUp(on: boolean) {
  try {
    localStorage.setItem(HEADS_UP_KEY, on ? "on" : "off");
  } catch {
    /* not remembered */
  }
  // Turning it off silences heads-ups on timers already running too.
  if (!on) commit(timers.map((t) => ({ ...t, warned: true })));
}

/** "4:05", "1:02:30" */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

// ── Sound and vibration ───────────────────────────────────────────────────────────────────────────
// Made with the Web Audio API (no sound files). Browsers only allow sound after a tap, so
// wakeAlarmAudio() runs on every timer tap. A kitchen alarm should be heard, so it doesn't use the
// "ambient" (silent-switch) audio session the wheel uses.

let ctx: AudioContext | null = null;

export function wakeAlarmAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    /* no sound on this browser: the screen and vibration still work */
  }
}

/** Three rising bell notes. Returns false when sound isn't allowed yet (no tap since the app opened). */
export function chime(soft = false): boolean {
  wakeAlarmAudio();
  if (!ctx || ctx.state !== "running") return false;
  const t0 = ctx.currentTime + 0.02;
  [784, 988, 1319].forEach((f, i) => {
    const t = t0 + i * 0.22;
    for (const [mult, vol] of [[1, 0.5], [2.01, 0.12]] as const) {
      const o = ctx!.createOscillator();
      const g = ctx!.createGain();
      o.type = "sine";
      o.frequency.value = f * mult;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol * (soft ? 0.35 : 1), t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(g).connect(ctx!.destination);
      o.start(t);
      o.stop(t + 0.95);
    }
  });
  return true;
}

export function buzz(pattern: number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* no vibration (iPhone, tablets, laptops) */
  }
}
