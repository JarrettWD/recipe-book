import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Step } from "../../lib/types";
import { durationLabel, findDurations, type Duration } from "./durations";
import { closePushOffer, offerPushIfNew, openPushOffer, turnOnPush, usePush } from "./push";
import {
  addMinute, buzz, chime, clock, headsUpOn, HEADS_UP_MS, leftMs, markWarned, pauseTimer, removeTimer,
  resumeTimer, setHeadsUp, startTimer, wakeAlarmAudio, type Timer,
} from "./timers";

/** Short name for a step: "Step 6 · simmer until tender" */
export function stepLabel(s: Step): string {
  const first = s.text.split(/[.;:!?]|,\s/)[0].trim();
  const short = first.length > 42 ? `${first.slice(0, 40).trimEnd()}…` : first;
  return `Step ${s.n} · ${short.charAt(0).toLowerCase()}${short.slice(1)}`;
}

/** The times found in a step, or the step's saved timer if the text names none. */
export function stepDurations(s: Step): Duration[] {
  const found = findDurations(s.text);
  if (found.length || !s.timer_sec) return found;
  return [{ sec: s.timer_sec, label: durationLabel(s.timer_sec) }];
}

// ── Buttons on a method step ─────────────────────────────────────────────────────────────────────

export function StepTimerButtons({ step, recipeId, recipeTitle, timers, now }: {
  step: Step; recipeId: string; recipeTitle: string; timers: Timer[]; now: number;
}) {
  const durations = stepDurations(step);
  if (!durations.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-3">
      {durations.map((d) => {
        const running = timers.find((t) => t.recipeId === recipeId && t.stepN === step.n && t.label.endsWith(`(${d.label})`));
        if (running) {
          const left = leftMs(running, now);
          return (
            <span key={d.sec} className="inline-flex min-h-14 items-center gap-2 rounded-xl border-2 border-cook bg-cook/10 px-4 text-xl font-semibold text-cook" role="status">
              ⏱ {left > 0 ? clock(left) : "Done"}
              {running.pausedLeft != null && <span className="text-base font-normal">(paused)</span>}
            </span>
          );
        }
        return (
          <button
            key={d.sec}
            type="button"
            className="btn-cook min-h-14 px-5 text-xl"
            onClick={() => {
              wakeAlarmAudio();
              startTimer({ recipeId, recipeTitle, stepN: step.n, label: `${stepLabel(step)} (${d.label})`, ms: d.sec * 1000 });
              offerPushIfNew();
            }}
          >
            ⏱ Start {d.label} timer
          </button>
        );
      })}
    </div>
  );
}

// ── The bar at the top of Cook mode ──────────────────────────────────────────────────────────────

export function TimerBar({ timers, now, recipeId }: { timers: Timer[]; now: number; recipeId: string }) {
  if (!timers.length) return null;
  const sorted = [...timers].sort((a, b) => leftMs(a, now) - leftMs(b, now));
  return (
    <section aria-label="Timers" className="max-h-[42dvh] overflow-y-auto border-b border-rule bg-paper-deep/95 px-3 py-2 backdrop-blur">
      <ul className="mx-auto grid max-w-5xl grid-cols-1 gap-2 md:grid-cols-2">
        {sorted.map((t) => {
          const left = leftMs(t, now);
          const paused = t.pausedLeft != null;
          const done = !paused && left <= 0;
          return (
            <li key={t.id} className={`flex min-w-0 items-center gap-1.5 rounded-xl border-2 bg-paper px-3 py-1.5 ${done ? "border-accent" : left <= HEADS_UP_MS && !paused ? "border-cook" : "border-rule"}`}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-soft">
                  {t.recipeId !== recipeId && <span className="font-semibold">{t.recipeTitle}: </span>}
                  {t.label}
                </p>
                <p className={`font-display text-3xl leading-tight font-semibold tabular-nums ${done ? "text-accent" : paused ? "text-ink-soft" : "text-ink"}`} aria-live="off">
                  {done ? "Time's up" : clock(left)}
                  {paused && <span className="ml-2 align-middle text-base font-normal">paused</span>}
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost size-12 shrink-0 px-0 text-2xl"
                aria-label={paused ? `Resume ${t.label}` : `Pause ${t.label}`}
                disabled={done}
                onClick={() => (wakeAlarmAudio(), paused ? resumeTimer(t.id) : pauseTimer(t.id))}
              >
                {paused ? "▶" : "⏸"}
              </button>
              <button type="button" className="btn-ghost h-12 shrink-0 px-2.5 text-lg font-semibold" aria-label={`Add a minute to ${t.label}`} onClick={() => (wakeAlarmAudio(), addMinute(t.id))}>
                +1 min
              </button>
              <button type="button" className="btn-ghost size-12 shrink-0 px-0 text-2xl" aria-label={`Cancel ${t.label}`} onClick={() => removeTimer(t.id)}>
                ✕
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── "+ Timer" ────────────────────────────────────────────────────────────────────────────────────

export function CustomTimerButton({ recipeId, recipeTitle }: { recipeId: string; recipeTitle: string }) {
  const [open, setOpen] = useState(false);
  const [mins, setMins] = useState("10");
  const [name, setName] = useState("");
  const minsRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) minsRef.current?.select();
  }, [open]);

  function start(e: FormEvent) {
    e.preventDefault();
    const m = parseFloat(mins.replace(",", "."));
    if (!(m > 0) || m > 24 * 60) return;
    wakeAlarmAudio();
    const label = durationLabel(Math.round(m * 60));
    startTimer({ recipeId, recipeTitle, stepN: null, label: name.trim() ? `${name.trim()} (${label})` : `Timer (${label})`, ms: Math.round(m * 60_000) });
    offerPushIfNew();
    setOpen(false);
    setName("");
  }

  return (
    <>
      <button type="button" className="btn-cook min-h-12 px-4 text-lg" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        + Timer
      </button>
      {open && (
        <form onSubmit={start} className="absolute inset-x-0 top-full z-20 border-b border-rule bg-paper px-4 py-4 shadow-lg">
          <div className="mx-auto flex max-w-3xl flex-wrap items-end gap-3">
            <label className="flex flex-col text-base font-semibold">
              Minutes
              <input ref={minsRef} value={mins} onChange={(e) => setMins(e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" className="field mt-1 h-14 w-28 text-2xl" aria-label="Minutes" />
            </label>
            <label className="flex min-w-40 flex-1 flex-col text-base font-semibold">
              Name (optional)
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Potatoes" className="field mt-1 h-14 text-xl" maxLength={40} />
            </label>
            <button type="submit" className="btn-cook h-14 px-6 text-xl">Start</button>
            <button type="button" className="btn-ghost h-14 px-4 text-lg" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
    </>
  );
}

// ── Lock-screen alarms (notifications) ───────────────────────────────────────────────────────────

/** The friendly explanation shown before the phone's own "Allow notifications?" question. */
export function PushOffer() {
  const { offerOpen } = usePush();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!offerOpen && !note) return null;
  if (note) {
    return (
      <div role="status" className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-xl items-center gap-3 rounded-2xl border-2 border-rule bg-paper p-4 text-lg shadow-xl">
        <p className="flex-1">{note}</p>
        <button type="button" className="btn-ghost min-h-12 px-4" onClick={() => setNote(null)}>OK</button>
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-ink/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="push-offer-title">
      <div className="w-full max-w-md rounded-2xl bg-paper p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl">
        <p aria-hidden className="text-5xl">🔔</p>
        <h2 id="push-offer-title" className="mt-2 font-display text-3xl font-semibold">Hear timers when the phone is locked?</h2>
        <p className="mt-3 text-lg text-ink-soft">
          If the screen turns off or you switch apps, Recipes can send a notification when a timer is done, and a 2-minute
          warning for long ones. The same step turns on the morning slow-cooker reminder, if you're on that list. Your phone will ask you to allow it.
        </p>
        <div className="mt-5 flex flex-col gap-3">
          <button
            type="button"
            autoFocus
            disabled={busy}
            className="btn-cook min-h-14 w-full text-xl"
            onClick={async () => {
              setBusy(true);
              const problem = await turnOnPush();
              setBusy(false);
              if (problem) setNote(problem);
            }}
          >
            {busy ? "Turning on…" : "Yes, turn on alerts"}
          </button>
          <button type="button" className="btn-ghost min-h-14 w-full text-lg" onClick={closePushOffer} disabled={busy}>
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}

/** One line under Method saying whether timers can ring on a locked phone. */
export function PushStatus() {
  const { state } = usePush();
  if (state === "unsupported") return null;
  const text: Record<typeof state, string> = {
    on: "🔔 Timers also alert you when the phone is locked or the app is closed.",
    ask: "🔕 Timers only ring while the app is open.",
    asked: "🔕 Timers only ring while the app is open.",
    blocked: "🔕 Notifications are blocked for this app. Allow them in the phone's settings to hear timers when it's locked.",
    "needs-install": "🔕 To hear timers when the phone is locked, add Recipes to your Home Screen (Share → Add to Home Screen) and cook from there.",
  };
  return (
    <p className="mt-1 flex min-h-12 flex-wrap items-center gap-x-3 text-base text-ink-soft">
      <span>{text[state]}</span>
      {(state === "ask" || state === "asked") && (
        <button type="button" className="btn-ghost min-h-12 px-4 text-base" onClick={openPushOffer}>
          Turn on alerts
        </button>
      )}
    </p>
  );
}

export function HeadsUpToggle() {
  const [on, setOn] = useState(headsUpOn);
  return (
    <label className="mt-2 flex min-h-12 cursor-pointer items-center gap-3 text-base text-ink-soft">
      <input type="checkbox" className="size-6 accent-[var(--color-cook)]" checked={on} onChange={(e) => (setHeadsUp(e.target.checked), setOn(e.target.checked))} />
      Warn me 2 minutes before the end of timers longer than 20 minutes
    </label>
  );
}

// ── When a timer finishes ────────────────────────────────────────────────────────────────────────

export function TimerAlerts({ timers, now, steps, recipeId, onNextStep }: {
  timers: Timer[]; now: number; steps: Step[]; recipeId: string; onNextStep: (n: number) => void;
}) {
  const finished = timers.filter((t) => t.pausedLeft == null && t.endsAt <= now).sort((a, b) => a.endsAt - b.endsAt);
  const first = finished[0];
  const ringing = !!first;
  const [soundBlocked, setSoundBlocked] = useState(false);

  // Repeating chime and vibration until "Got it".
  useEffect(() => {
    if (!ringing) return;
    const ring = () => {
      setSoundBlocked(!chime());
      buzz([500, 250, 500, 250, 500]);
    };
    ring();
    const id = window.setInterval(ring, 2600);
    const title = document.title;
    let flip = false;
    const t = window.setInterval(() => (document.title = (flip = !flip) ? "⏰ Time's up!" : title), 1000);
    return () => {
      window.clearInterval(id);
      window.clearInterval(t);
      document.title = title;
      buzz([0]);
    };
  }, [ringing]);

  // 2-minute heads-up for long timers: one soft chime and a banner for 15 seconds.
  const [headsUp, setHeadsUpBanner] = useState<Timer | null>(null);
  const due = timers.find((t) => !t.warned && t.pausedLeft == null && t.endsAt - now <= HEADS_UP_MS && t.endsAt > now);
  useEffect(() => {
    if (!due) return;
    markWarned(due.id);
    setHeadsUpBanner(due);
    chime(true);
    buzz([200]);
  }, [due]);
  useEffect(() => {
    if (!headsUp) return;
    const id = window.setTimeout(() => setHeadsUpBanner(null), 15_000);
    return () => window.clearTimeout(id);
  }, [headsUp]);
  // A timer that has finished (or gone) since needs no heads-up banner.
  const banner = headsUp && timers.some((t) => t.id === headsUp.id && t.endsAt > now) ? timers.find((t) => t.id === headsUp.id)! : null;

  if (!first) {
    return banner ? (
      <div role="status" className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-xl items-center gap-3 rounded-2xl border-2 border-cook bg-paper p-4 text-lg shadow-xl">
        <span aria-hidden className="text-3xl">⏳</span>
        <p className="flex-1">
          <strong>{clock(leftMs(banner, now))} left</strong> · {banner.label}
        </p>
        <button type="button" className="btn-ghost min-h-12 px-4 text-lg" onClick={() => setHeadsUpBanner(null)}>OK</button>
      </div>
    ) : null;
  }

  const sameRecipe = first.recipeId === recipeId;
  const idx = sameRecipe && first.stepN != null ? steps.findIndex((s) => s.n === first.stepN) : -1;
  const next = idx >= 0 ? steps[idx + 1] : undefined;
  const lateMin = Math.floor((now - first.endsAt) / 60_000);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="timeup-title"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-cook p-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center text-paper"
      onPointerDown={() => (wakeAlarmAudio(), setSoundBlocked(false))}
    >
      <p aria-hidden className="animate-bounce text-7xl sm:text-8xl">⏰</p>
      <div className="max-w-2xl">
        <h2 id="timeup-title" className="font-display text-4xl leading-tight font-semibold sm:text-6xl">
          {next ? `Time for step ${next.n}: ${shortStep(next.text)}` : "Time's up!"}
        </h2>
        <p className="mt-4 text-xl opacity-90 sm:text-2xl">
          {first.recipeId !== recipeId && `${first.recipeTitle}: `}
          {first.label} is done{lateMin >= 1 ? ` (finished ${lateMin} min ago)` : ""}.
        </p>
        {finished.length > 1 && <p className="mt-2 text-lg font-semibold">+ {finished.length - 1} more timer{finished.length > 2 ? "s" : ""} done</p>}
        {soundBlocked && <p className="mt-2 text-base opacity-80">Tap anywhere to hear the alarm.</p>}
      </div>
      <div className="flex w-full max-w-md flex-col gap-3">
        <button type="button" autoFocus className="min-h-16 w-full rounded-2xl bg-paper text-2xl font-semibold text-cook shadow-lg" onClick={() => removeTimer(first.id)}>
          Got it
        </button>
        {next && (
          <button
            type="button"
            className="min-h-16 w-full rounded-2xl border-2 border-paper text-2xl font-semibold"
            onClick={() => {
              removeTimer(first.id);
              onNextStep(next.n);
            }}
          >
            Go to next step →
          </button>
        )}
      </div>
    </div>
  );
}

function shortStep(text: string): string {
  const first = text.split(/[.;!?]/)[0].trim();
  const s = first.length > 60 ? `${first.slice(0, 58).trimEnd()}…` : first;
  return s.charAt(0).toLowerCase() + s.slice(1);
}
