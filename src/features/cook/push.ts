import { useSyncExternalStore } from "react";
import { supabase } from "../../lib/supabase";
import { getTimers, subscribe as onTimersChange, type Timer } from "./timers";

/*
 * Lock-screen alarms (Web Push). While a timer runs, this phone's push "address" and the timer's end time
 * are kept in the active_timers table; a Supabase job checks every minute and sends the notification
 * (supabase/functions/timer-push). Pausing, cancelling or finishing a timer deletes its row, which
 * cancels the alarm. Notifications need the installed app on iPhone/iPad (iOS 16.4+).
 */

/** Public half of the app's VAPID key pair (the private half is a Supabase secret). */
const VAPID_PUBLIC_KEY = "BNcnyu1CBYqa-P9K22f9wRJnd9koB7rPB0FdwSupX0PkPGXqL-79EyMfgefh0BUMl4Usihr1YZGnLgXRdPNBN7k";
const ASKED_KEY = "cook-push-asked";
const SYNCED_KEY = "cook-push-synced";

export type PushState = "unsupported" | "needs-install" | "ask" | "asked" | "on" | "blocked";

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

function computeState(): PushState {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return isIos() && !standalone() ? "needs-install" : "unsupported";
  }
  if (Notification.permission === "granted") return "on";
  if (Notification.permission === "denied") return "blocked";
  return localStorage.getItem(ASKED_KEY) ? "asked" : "ask";
}

// A tiny store so every part of Cook mode sees the same state.
let state: PushState = "unsupported";
let offerOpen = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const refresh = () => {
  state = computeState();
  emit();
};
try {
  state = computeState();
} catch {
  /* very old browser */
}

export function usePush(): { state: PushState; offerOpen: boolean } {
  const snap = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => `${state}|${offerOpen}`,
  );
  const [s, o] = snap.split("|");
  return { state: s as PushState, offerOpen: o === "true" };
}

/** After a timer starts: the first time, show the friendly explanation before the phone's own question. */
export function offerPushIfNew() {
  if (state === "ask" && !offerOpen) {
    offerOpen = true;
    emit();
  }
}
export function openPushOffer() {
  offerOpen = true;
  emit();
}
export function closePushOffer() {
  offerOpen = false;
  try {
    localStorage.setItem(ASKED_KEY, "1");
  } catch {
    /* not remembered */
  }
  refresh();
}

/** Must run straight from a tap ("Yes, turn on alerts"): asks the phone, then subscribes. */
export async function turnOnPush(): Promise<string | null> {
  try {
    const answer = await Notification.requestPermission();
    closePushOffer();
    if (answer !== "granted") return answer === "denied" ? "Notifications are blocked. You can allow them in the phone's settings for this app." : null;
    const sub = await subscription(true);
    if (!sub) return "This phone couldn't set up notifications. The timers still ring while the app is open.";
    // The same step also signs this phone up for slow-cooker reminders (it gets them only if it's on the list).
    localStorage.removeItem(REMINDER_OFF_KEY);
    await savePhone(sub, true);
    await sync(true);
    return null;
  } catch (e) {
    closePushOffer();
    return `Couldn't turn on notifications: ${(e as Error).message}`;
  }
}

// ── Slow-cooker reminders (the meal plan) ──────────────────────────────────────────────────────────

/*
 * One phone, one step: timers and reminders share this phone's notification permission and push address.
 * Allowing alerts in Cook mode or tapping "Turn on notifications on this phone" on the plan both turn on both.
 * Both only go to phones saved for that person (push_devices); "Turn off" keeps the phone saved, without
 * reminders, so that its timers still work. Signing out forgets the phone.
 */
const REMINDER_KEY = "plan-reminder-endpoint";
/** Set when someone tapped "Turn off" for reminders on this phone: don't sign it up again by itself. */
const REMINDER_OFF_KEY = "plan-reminder-off";

/** Saves this phone's push address for the person signed in. `reminders`: on, off, or leave it as it is. */
async function savePhone(sub: PushSubscription, reminders?: boolean): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) return "Please sign in first.";
  const { error } = await supabase.rpc("save_push_device", { sub: sub.toJSON(), ...(reminders === undefined ? {} : { p_reminders: reminders }) });
  if (error) return `Couldn't save this phone: ${error.message}`;
  localStorage.setItem(REMINDER_KEY, sub.endpoint);
  localStorage.setItem(`${REMINDER_KEY}-user`, data.session.user.id);
  return null;
}

/**
 * Phones that already allow notifications (after signing in again, or with a new push address) are saved
 * without another tap; without reminders if those were turned off here.
 */
export async function keepPhoneSaved(): Promise<void> {
  try {
    if (computeState() !== "on") return;
    const sub = await subscription(false);
    const { data } = await supabase.auth.getSession();
    if (!sub || !data.session) return;
    const savedFor = localStorage.getItem(`${REMINDER_KEY}-user`);
    if (localStorage.getItem(REMINDER_KEY) === sub.endpoint && savedFor === data.session.user.id) return;
    await savePhone(sub, localStorage.getItem(REMINDER_OFF_KEY) ? false : undefined);
  } catch {
    /* tried again next time */
  }
}

/** Is this phone saved for the signed-in person's slow-cooker reminders? */
export async function reminderPhoneOn(): Promise<boolean> {
  try {
    if (computeState() !== "on" || localStorage.getItem(REMINDER_OFF_KEY)) return false;
    const sub = await subscription(false);
    return !!sub && localStorage.getItem(REMINDER_KEY) === sub.endpoint;
  } catch {
    return false;
  }
}

/**
 * Before signing out: this phone stops getting the person's reminders and timer alerts. If the book can't be
 * reached to say so, the phone gives up its push address instead, so nothing can arrive either way.
 */
export async function forgetPhone(): Promise<void> {
  const sub = await subscription(false).catch(() => null);
  const timerIds = Object.keys(synced);
  synced = {};
  saveSynced();
  localStorage.removeItem(REMINDER_KEY);
  localStorage.removeItem(`${REMINDER_KEY}-user`);
  const soon = () => AbortSignal.timeout(5000);
  if (timerIds.length) await supabase.from("active_timers").delete().in("id", timerIds).abortSignal(soon());
  if (!sub) return;
  const { data, error } = await supabase.from("push_devices").delete().eq("endpoint", sub.endpoint).select("endpoint").abortSignal(soon());
  // No error but nothing deleted can also mean the sign-in had lapsed: give the address up to be sure.
  if (error || !data?.length) await sub.unsubscribe();
}

/** Must run straight from a tap: asks the phone, then saves it for the person signed in (push_devices). */
export async function turnOnReminders(): Promise<string | null> {
  const now = computeState();
  if (now === "needs-install") return "On iPhone and iPad, add the app to the Home Screen first (Share, then Add to Home Screen), and open it from there.";
  if (now === "unsupported") return "This browser can't show notifications. Try the installed app, or Chrome or Safari.";
  try {
    const answer = await Notification.requestPermission();
    refresh();
    if (answer !== "granted") return answer === "denied" ? "Notifications are blocked. You can allow them in the phone's settings for this app." : "Notifications weren't turned on.";
    const sub = await subscription(true);
    if (!sub) return "This phone couldn't set up notifications here. Open the installed app (or the web address) and try again.";
    localStorage.removeItem(REMINDER_OFF_KEY);
    localStorage.setItem(ASKED_KEY, "1"); // Cook mode won't ask again: its alerts are on too
    refresh();
    const problem = await savePhone(sub, true);
    if (!problem) await sync(true); // any timer already running gets its lock-screen alarm
    return problem;
  } catch (e) {
    return `Couldn't turn on reminders: ${(e as Error).message}`;
  }
}

/** Stops reminders on this phone (the timers' alarms still work). */
export async function turnOffReminders(): Promise<string | null> {
  try {
    const sub = await subscription(false);
    if (sub) {
      const problem = await savePhone(sub, false);
      if (problem) return problem;
    }
    localStorage.setItem(REMINDER_OFF_KEY, "1");
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

async function subscription(create: boolean): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
  if (!reg) return null; // no service worker (e.g. while developing): in-app alarms only
  const existing = await reg.pushManager.getSubscription();
  if (existing || !create) return existing;
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: VAPID_PUBLIC_KEY });
}

// ── Keeping active_timers in step ─────────────────────────────────────────────────────────────────

/** What this phone last sent, per timer id: "endsAt|label|heads-up" */
let synced: Record<string, string> = (() => {
  try {
    return JSON.parse(localStorage.getItem(SYNCED_KEY) ?? "{}");
  } catch {
    return {};
  }
})();
const saveSynced = () => {
  try {
    localStorage.setItem(SYNCED_KEY, JSON.stringify(synced));
  } catch {
    /* fine */
  }
};

const fingerprint = (t: Timer) => `${t.endsAt}|${t.label}|${t.warned ? 0 : 2}`;
let running: Promise<void> = Promise.resolve();

/** Pushes the differences to the database, one sync at a time. */
function sync(force = false): Promise<void> {
  running = running.then(() => doSync(force)).catch((e) => console.warn("Timer alarms: couldn't sync", e));
  return running;
}

async function doSync(force: boolean) {
  if (state !== "on" && !Object.keys(synced).length) return;
  // Running timers (and finished ones still on screen, whose alarm may still be on its way) keep their row.
  const keep = getTimers().filter((t) => t.pausedLeft == null);
  const gone = Object.keys(synced).filter((id) => !keep.some((t) => t.id === id));
  if (gone.length) {
    const { error } = await supabase.from("active_timers").delete().in("id", gone);
    if (!error) {
      gone.forEach((id) => delete synced[id]);
      saveSynced();
    }
  }
  if (state !== "on") return;
  const changed = keep.filter((t) => t.endsAt > Date.now() && (force || synced[t.id] !== fingerprint(t)));
  if (!changed.length) return;
  const sub = await subscription(false);
  const { data: auth } = await supabase.auth.getSession();
  const userId = auth.session?.user.id;
  if (!sub || !userId) return;
  await keepPhoneSaved(); // alarms only go to a phone that's saved for this person
  const json = sub.toJSON();
  const rows = changed.map((t) => ({
    id: t.id,
    recipe_id: t.recipeId,
    step_n: t.stepN,
    user_id: userId,
    ends_at: new Date(t.endsAt).toISOString(),
    early_warning_min: t.warned ? null : 2,
    heads_up_sent_at: null,
    fired_at: null,
    status: "running",
    label: t.label,
    push_subscription: { endpoint: json.endpoint, keys: json.keys },
  }));
  const { error } = await supabase.from("active_timers").upsert(rows);
  if (error) throw error;
  changed.forEach((t) => (synced[t.id] = fingerprint(t)));
  saveSynced();
}

let started = false;
/** Called once by Cook mode: follows the timers from then on. */
export function startPushSync() {
  if (started) return;
  started = true;
  onTimersChange(() => void sync());
  // Back in the app: permission may have been changed in the phone's settings.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refresh();
      void sync();
    }
  });
  void sync(true);
  void keepPhoneSaved();
}
