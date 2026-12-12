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

/** A cheerful "ta-da": a quick C-E-G run, then a bright C major chord. */
export function tada() {
  const c = ready();
  if (!c) return;
  const t = c.currentTime + 0.02;
  const master = c.createGain();
  master.gain.value = 0.16;
  master.connect(c.destination);
  const note = (freq: number, start: number, length: number, level: number) => {
    for (const [type, mult, lv] of [["triangle", 1, 1], ["sine", 2, 0.35]] as const) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      o.frequency.value = freq * mult;
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(level * lv, start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, start + length);
      o.connect(g).connect(master);
      o.start(start);
      o.stop(start + length + 0.05);
    }
  };
  [523.25, 659.25, 783.99].forEach((f, i) => note(f, t + i * 0.09, 0.18, 0.8));
  [523.25, 659.25, 783.99, 1046.5].forEach((f) => note(f, t + 0.3, 1.3, 0.6));
}
