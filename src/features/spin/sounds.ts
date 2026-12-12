/*
 * Wheel sounds, made on the spot with the Web Audio API (no sound files to download).
 * Browsers only allow sound after a tap, so wakeAudio() is called from the Spin tap.
 * iPhone/iPad: the "ambient" audio session obeys the silent switch. Android gives web pages no way
 * to know the ring mode, so there the mute button is the way to keep it quiet.
 */

const KEY = "spin-sound";
let ctx: AudioContext | null = null;
let lastTick = 0;

export const soundOn = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};
export const setSoundOn = (on: boolean) => {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* private mode: just not remembered */
  }
};

/** Call from a tap. Starts (or resumes) the audio; returns false when this browser has no Web Audio. */
export function wakeAudio(): boolean {
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return false;
      const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = "ambient"; // respect the silent switch where the phone lets us
      ctx = new AC();
    }
    if (ctx.state === "suspended") void ctx.resume();
    return true;
  } catch {
    return false;
  }
}

function ready(): AudioContext | null {
  return ctx && ctx.state === "running" ? ctx : null;
}

/** A short wooden "tick" as a slice passes the moose. */
export function tick() {
  const c = ready();
  if (!c) return;
  const now = performance.now();
  if (now - lastTick < 28) return; // at full speed, don't let ticks blur into a buzz
  lastTick = now;
  const t = c.currentTime;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "triangle";
  o.frequency.setValueAtTime(1900, t);
  o.frequency.exponentialRampToValueAtTime(700, t + 0.035);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.22, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + 0.06);
}

/** The running audio, for the fanfares (null until a tap has woken it, or when there is none). */
export const runningAudio = ready;
