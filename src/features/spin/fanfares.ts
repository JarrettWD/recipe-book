import { runningAudio } from "./sounds";

/*
 * Three ORIGINAL 8-bit style fanfares for the end of a spin, played with the Web Audio API (no sound
 * files). The tunes were written for this app; none follows the melody of any existing game music.
 * Each score is a list of notes (MIDI numbers, start and length in seconds), so we also know exactly
 * when the final chord lands: that's when Chef Moose strikes his pose.
 */

export type FanfareId = "level" | "bigwin" | "sparkle";

type Voice = "pulse" | "square" | "triangle" | "sine" | "brass";
interface Note {
  m: number; // MIDI note number (60 = middle C)
  t: number; // start, seconds
  d: number; // length, seconds
  v: Voice;
  g: number; // loudness 0–1
}
interface Score {
  notes: Note[];
  /** When the final chord starts (the moose's pose), seconds */
  poseAt: number;
  /** When the last sound has died away, seconds */
  length: number;
  /** A little echo for sparkle */
  echo?: boolean;
}

/** Writes a line of notes from [midi, beats] pairs (midi null = a rest). Returns the end time. */
function line(out: Note[], start: number, beat: number, v: Voice, g: number, steps: [number | null, number][], legato = 0.9) {
  let t = start;
  for (const [m, beats] of steps) {
    if (m != null) out.push({ m, t, d: beats * beat * legato, v, g });
    t += beats * beat;
  }
  return t;
}
const chord = (out: Note[], t: number, d: number, v: Voice, g: number, ms: number[]) =>
  ms.forEach((m) => out.push({ m, t, d, v, g }));

// Note numbers used below
const F3 = 53, Bb3 = 58, C4 = 60, E4 = 64, F4 = 65, G4 = 67, A4 = 69, Bb4 = 70;
const C5 = 72, D5 = 74, E5 = 76, F5 = 77, G5 = 79, A5 = 81, B5 = 83, C6 = 84, D6 = 86, F6 = 89;

/** "Level Complete": a quick bouncy run up, a catchy little phrase, then a big held F major chord with sparkle. */
function levelComplete(): Score {
  const n: Note[] = [];
  const b = 0.13;
  // Bouncy pentatonic run up, then the phrase
  let t = line(n, 0, b, "pulse", 0.55, [[F5, 0.5], [G5, 0.5], [A5, 0.5], [C6, 0.5], [D6, 0.5], [F6, 1]]);
  t = line(n, t, b, "pulse", 0.55, [[D6, 1], [C6, 0.5], [D6, 0.5], [F6, 1], [D6, 1], [C6, 1], [A5, 1], [C6, 2]]);
  // Bouncing bass under the phrase
  line(n, 0.455, b * 2, "triangle", 0.7, [[F3, 1], [C4, 1], [F3, 1], [C4, 1]], 0.6);
  // Cadence: Bb, C, then home to F
  chord(n, t, b * 0.9, "square", 0.32, [Bb4, D5, F5]);
  n.push({ m: Bb3, t, d: b * 0.9, v: "triangle", g: 0.7 });
  chord(n, t + b, b * 0.9, "square", 0.32, [C5, E5, G5]);
  n.push({ m: C4, t: t + b, d: b * 0.9, v: "triangle", g: 0.7 });
  const pose = t + 2 * b;
  chord(n, pose, 1.6, "square", 0.3, [F4, A4, C5, F5]);
  n.push({ m: F3, t: pose, d: 1.6, v: "triangle", g: 0.8 });
  // Sparkle on top
  [101, 105, 108, 113, 108, 113].forEach((m, i) => n.push({ m: m - 12, t: pose + 0.08 + i * 0.07, d: 0.12, v: "sine", g: 0.3 }));
  return { notes: n, poseAt: pose, length: pose + 1.7 };
}

/** "Big Win": slower and grand, a brassy two-voice call that climbs to a held C major chord, with drum-like hits. */
function bigWin(): Score {
  const n: Note[] = [];
  const b = 0.28;
  // Melody and a harmony part a third or so below
  const t = line(n, 0, b, "brass", 0.6, [[G4, 0.5], [C5, 0.5], [E5, 1], [D5, 0.5], [E5, 0.5], [G5, 1.5], [A5, 0.5], [G5, 1]], 0.94);
  line(n, 0, b, "brass", 0.38, [[E4, 0.5], [G4, 0.5], [C5, 1], [B5 - 12, 0.5], [C5, 0.5], [E5, 1.5], [F5, 0.5], [D5, 1]], 0.94);
  // Low "timpani" on the strong beats
  [0, 2, 4, 5.5].forEach((beat) => n.push({ m: C4 - 24, t: beat * b, d: 0.22, v: "triangle", g: 0.9 }));
  const pose = t;
  chord(n, pose, 2.0, "brass", 0.42, [C4, E4, G4, C5, E5]);
  n.push({ m: C4 - 24, t: pose, d: 2.0, v: "triangle", g: 0.9 });
  // A drum roll into the chord
  for (let i = 0; i < 6; i++) n.push({ m: G4 - 24, t: pose - 0.24 + i * 0.04, d: 0.05, v: "triangle", g: 0.5 });
  return { notes: n, poseAt: pose, length: pose + 2.1 };
}

/** "Candy Sparkle": twinkly, high and sweet, in E major, ending on a shimmering chord. */
function candySparkle(): Score {
  const n: Note[] = [];
  const b = 0.12;
  const E6 = 88, Gs6 = 92, B6 = 95, E7 = 100, Ds7 = 99, A6 = 93, Fs6 = 90;
  let t = line(n, 0, b, "triangle", 0.6, [[E6, 0.5], [Gs6, 0.5], [B6, 0.5], [E7, 0.5], [Ds7, 1], [B6, 0.5], [Gs6, 0.5], [A6, 1]]);
  t = line(n, t, b, "triangle", 0.6, [[B6, 1], [Gs6, 0.5], [E6, 0.5], [Fs6, 1], [Gs6, 1], [B6, 2]]);
  // Music-box bell an octave up on every other note
  n.filter((x) => x.v === "triangle").forEach((x, i) => i % 2 === 0 && n.push({ ...x, m: x.m + 12, v: "sine", g: 0.22, d: 0.1 }));
  const pose = t;
  chord(n, pose, 1.8, "triangle", 0.45, [76, 80, 83, 88]); // E major
  n.push({ m: 64, t: pose, d: 1.8, v: "sine", g: 0.5 });
  // Glitter: a few high twinkles scattered over the chord
  [[107, 0.05], [104, 0.2], [112, 0.33], [107, 0.5], [111, 0.7], [116, 0.9]].forEach(([m, dt]) =>
    n.push({ m, t: pose + dt, d: 0.09, v: "sine", g: 0.28 }),
  );
  return { notes: n, poseAt: pose, length: pose + 1.95, echo: true };
}

const SCORES: Record<FanfareId, Score> = { level: levelComplete(), bigwin: bigWin(), sparkle: candySparkle() };

export const FANFARES: { id: FanfareId; name: string; blurb: string }[] = [
  { id: "level", name: "Level Complete", blurb: "Fast and bouncy, with a big finish" },
  { id: "bigwin", name: "Big Win", blurb: "Slow, grand trumpets" },
  { id: "sparkle", name: "Candy Sparkle", blurb: "Twinkly, high and sweet" },
];

/** Moose timing for a fanfare, in milliseconds (also used when the sound is muted). */
export const fanfareTiming = (id: FanfareId) => ({
  poseMs: Math.round(SCORES[id].poseAt * 1000),
  lengthMs: Math.round(SCORES[id].length * 1000),
});

const KEY = "spin-fanfare";
export function chosenFanfare(): FanfareId {
  try {
    const v = localStorage.getItem(KEY);
    return v === "level" || v === "bigwin" || v === "sparkle" ? v : "level";
  } catch {
    return "level";
  }
}
export function chooseFanfare(id: FanfareId) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private mode: just not remembered */
  }
}

let pulseWave: PeriodicWave | null = null;
/** A thin 25% pulse wave: the classic 8-bit lead sound. */
function pulse(c: AudioContext) {
  if (pulseWave) return pulseWave;
  const N = 32;
  const real = new Float32Array(N);
  const imag = new Float32Array(N);
  for (let k = 1; k < N; k++) real[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * 0.25);
  return (pulseWave = c.createPeriodicWave(real, imag));
}

let current: GainNode | null = null;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** Plays a fanfare now (stopping one already playing). Silent if the audio isn't running. */
export function playFanfare(id: FanfareId) {
  const c = runningAudio();
  if (!c) return;
  if (current) {
    const old = current;
    old.gain.setTargetAtTime(0, c.currentTime, 0.03);
    setTimeout(() => old.disconnect(), 300);
  }
  const score = SCORES[id];
  const start = c.currentTime + 0.03;
  const master = c.createGain();
  master.gain.value = 0.2;
  master.connect(c.destination);
  current = master;
  let bus: AudioNode = master;
  if (score.echo) {
    const delay = c.createDelay();
    delay.delayTime.value = 0.16;
    const fb = c.createGain();
    fb.gain.value = 0.3;
    const dry = c.createGain();
    dry.connect(master);
    dry.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(master);
    bus = dry;
  }
  for (const note of score.notes) {
    const t = start + note.t;
    const end = t + note.d;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = hz(note.m);
    let out: AudioNode = g;
    if (note.v === "pulse") o.setPeriodicWave(pulse(c));
    else if (note.v === "brass") {
      // Square through a filter that opens as the note starts, with a gentle vibrato: trumpet-ish
      o.type = "square";
      const f = c.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.setValueAtTime(600, t);
      f.frequency.exponentialRampToValueAtTime(3200, t + 0.06);
      f.frequency.exponentialRampToValueAtTime(1800, end);
      g.connect(f);
      out = f;
      const lfo = c.createOscillator();
      const depth = c.createGain();
      lfo.frequency.value = 5.5;
      depth.gain.setValueAtTime(0, t);
      depth.gain.linearRampToValueAtTime(hz(note.m) * 0.006, t + 0.25);
      lfo.connect(depth).connect(o.frequency);
      lfo.start(t);
      lfo.stop(end + 0.1);
    } else o.type = note.v;
    const attack = note.v === "brass" ? 0.035 : 0.006;
    const level = note.g * (note.v === "pulse" || note.v === "square" || note.v === "brass" ? 0.5 : 1);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + attack);
    g.gain.setValueAtTime(level, Math.max(t + attack, end - 0.04));
    g.gain.exponentialRampToValueAtTime(0.0001, end + (note.d > 0.5 ? 0.35 : 0.06));
    o.connect(g);
    out.connect(bus);
    o.start(t);
    o.stop(end + 0.45);
  }
}

/** Fades out a fanfare that is still playing (e.g. when the wheel spins again). */
export function stopFanfare() {
  const c = runningAudio();
  if (!current || !c) return;
  const old = current;
  current = null;
  old.gain.setTargetAtTime(0, c.currentTime, 0.03);
  setTimeout(() => old.disconnect(), 300);
}