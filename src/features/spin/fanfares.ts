import { runningAudio } from "./sounds";

/*
 * Six ORIGINAL 8-bit style fanfares for the end of a spin, played with the Web Audio API (no sound
 * files). The tunes were written for this app; none follows the melody of any existing game, film or
 * TV music. Each score is a list of notes (MIDI numbers, start and length in seconds), so we also
 * know exactly when the final chord lands: that's when Chef Moose strikes his pose.
 */

export type FanfareId = "level" | "bigwin" | "sparkle" | "parade" | "disco" | "rocket";
/** What the family picked: one fanfare, or a different random one each spin. */
export type FanfareChoice = FanfareId | "surprise";

/** Drums and effects: noise (snare, claps, hi-hat) through a filter, a thumping kick, a rising whoosh. */
type Voice = "pulse" | "square" | "triangle" | "sine" | "brass" | "noise" | "kick" | "whoosh";
interface Note {
  m: number; // MIDI note number (60 = middle C); for a whoosh, where its tone starts
  t: number; // start, seconds
  d: number; // length, seconds
  v: Voice;
  g: number; // loudness 0–1
  /** noise: filter centre in Hz (high = hi-hat, mid = clap/snare) */
  hz?: number;
  /** whoosh: the note its tone rises to */
  to?: number;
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

// Drum helpers
const snare = (n: Note[], t: number, g = 0.5) => n.push({ m: 0, t, d: 0.12, v: "noise", g, hz: 1900 });
const clap = (n: Note[], t: number, g = 0.55) =>
  [0, 0.012, 0.024].forEach((dt, i) => n.push({ m: 0, t: t + dt, d: i === 2 ? 0.14 : 0.02, v: "noise", g, hz: 1300 }));
const hat = (n: Note[], t: number, g = 0.22) => n.push({ m: 0, t, d: 0.04, v: "noise", g, hz: 8000 });
const kick = (n: Note[], t: number, g = 0.9) => n.push({ m: 0, t, d: 0.18, v: "kick", g });

/** "Moose Parade": a snare roll, a proud march tune over oom-pah bass, and a big finish in B-flat. */
function mooseParade(): Score {
  const n: Note[] = [];
  const e = 0.15; // an eighth note; a march step is two
  // Snare roll getting louder
  for (let i = 0; i < 12; i++) snare(n, i * 0.04, 0.15 + i * 0.03);
  const s = 0.5;
  // The tune: F Bb D Bb | C Eb D(long) | F(dotted) Eb D C
  const F4b = 65, Bb4b = 70, D5b = 74, C5b = 72, Eb5 = 75, F5b = 77;
  const end = line(n, s, e, "brass", 0.55, [
    [F4b, 1], [Bb4b, 1], [D5b, 1], [Bb4b, 1],
    [C5b, 1], [Eb5, 1], [D5b, 2],
    [F5b, 1.5], [Eb5, 0.5], [D5b, 1], [C5b, 1],
  ], 0.85);
  // Oom-pah: a low note on each step, a short chord between
  const steps: [number, number[]][] = [
    [46, [62, 65]], [41, [62, 65]], // Bb
    [39, [63, 67]], [46, [62, 65]], // Eb, Bb
    [41, [63, 69]], [41, [63, 69]], // F7
  ];
  steps.forEach(([low, pah], i) => {
    const t = s + i * 2 * e;
    n.push({ m: low, t, d: e * 0.8, v: "triangle", g: 0.85 });
    chord(n, t + e, e * 0.6, "square", 0.22, pah);
    snare(n, t + e, 0.25);
  });
  // Roll into the finish
  for (let i = 0; i < 5; i++) snare(n, end - 0.2 + i * 0.04, 0.3 + i * 0.06);
  const pose = end;
  chord(n, pose, 1.3, "brass", 0.45, [58, 62, 65, 70, 74]); // Bb major, wide
  n.push({ m: 34, t: pose, d: 1.3, v: "triangle", g: 0.9 });
  kick(n, pose, 1);
  n.push({ m: 0, t: pose, d: 0.9, v: "noise", g: 0.25, hz: 7000 }); // cymbal crash
  return { notes: n, poseAt: pose, length: pose + 1.45 };
}

/** "Dessert Disco": four-on-the-floor kick, hi-hats, handclaps, an octave-bouncing bass, a sparkly Dmaj9. */
function dessertDisco(): Score {
  const n: Note[] = [];
  const x = 0.1; // a sixteenth note (150 beats a minute)
  const beat = 4 * x;
  const bars = 2.4; // seconds of groove before the final chord
  for (let t = 0; t < bars - 0.01; t += beat) {
    kick(n, t, 0.85);
    hat(n, t + 2 * x);
  }
  [1, 3, 5].forEach((b) => clap(n, b * beat)); // claps on 2 and 4
  // Bouncy bass, eighths: D D' D C' D A C' D' | G G' A A'
  line(n, 0, 2 * x, "triangle", 0.85, [
    [38, 1], [50, 1], [38, 1], [48, 1], [38, 1], [45, 1], [48, 1], [50, 1],
    [43, 1], [55, 1], [45, 1], [57, 1],
  ], 0.7);
  // Syncopated lead
  const A4d = 69, C5d = 72, D5d = 74, E5d = 76, F5d = 77, G4d = 67;
  line(n, 0, x, "pulse", 0.5, [
    [null, 2], [A4d, 1], [C5d, 1], [D5d, 2], [null, 1], [F5d, 1], [E5d, 1], [D5d, 1], [C5d, 2], [A4d, 2],
    [null, 1], [G4d, 1], [A4d, 1], [C5d, 1], [D5d, 2], [E5d, 2],
  ], 0.75);
  const pose = bars;
  chord(n, pose, 1.2, "square", 0.26, [62, 66, 69, 73, 76]); // D major 9
  n.push({ m: 38, t: pose, d: 1.2, v: "triangle", g: 0.9 });
  kick(n, pose);
  clap(n, pose, 0.6);
  [93, 97, 100, 104, 100, 105].forEach((m, i) => n.push({ m, t: pose + 0.1 + i * 0.08, d: 0.1, v: "sine", g: 0.3 }));
  return { notes: n, poseAt: pose, length: pose + 1.35 };
}

/** "Rocket Launch": a rising whoosh, countdown blips, a fast run up, then a big bright A major liftoff. */
function rocketLaunch(): Score {
  const n: Note[] = [];
  n.push({ m: 48, to: 96, t: 0, d: 1.45, v: "whoosh", g: 0.45 });
  // Countdown: five falling blips
  [81, 79, 77, 76, 74].forEach((m, i) => n.push({ m, t: 0.2 + i * 0.22, d: 0.07, v: "square", g: 0.45 }));
  // Fast run up an A major scale
  const run = [69, 71, 73, 74, 76, 78, 80, 81, 83, 85, 86, 88];
  run.forEach((m, i) => n.push({ m, t: 1.32 + i * 0.05, d: 0.05, v: "pulse", g: 0.45 }));
  const pose = 1.32 + run.length * 0.05 + 0.04;
  chord(n, pose, 1.5, "brass", 0.45, [57, 64, 69, 73, 76, 81]); // A major, bright and wide
  n.push({ m: 33, t: pose, d: 1.5, v: "triangle", g: 0.9 });
  kick(n, pose, 1);
  n.push({ m: 0, t: pose, d: 1.0, v: "noise", g: 0.2, hz: 7000 });
  [[105, 0.1], [109, 0.28], [112, 0.45], [105, 0.62], [117, 0.8], [112, 1.0], [109, 1.2]].forEach(([m, dt]) =>
    n.push({ m, t: pose + dt, d: 0.09, v: "sine", g: 0.28 }),
  );
  return { notes: n, poseAt: pose, length: pose + 1.65, echo: true };
}

const SCORES: Record<FanfareId, Score> = {
  level: levelComplete(),
  bigwin: bigWin(),
  sparkle: candySparkle(),
  parade: mooseParade(),
  disco: dessertDisco(),
  rocket: rocketLaunch(),
};

export const FANFARES: { id: FanfareId; name: string; blurb: string }[] = [
  { id: "level", name: "Level Complete", blurb: "Fast and bouncy, with a big finish" },
  { id: "bigwin", name: "Big Win", blurb: "Slow, grand trumpets" },
  { id: "sparkle", name: "Candy Sparkle", blurb: "Twinkly, high and sweet" },
  { id: "parade", name: "Chef Moose Parade", blurb: "Marching band, oom-pah and drums" },
  { id: "disco", name: "Dessert Disco", blurb: "Funky bass and handclaps" },
  { id: "rocket", name: "Rocket Launch", blurb: "Whoosh, countdown, liftoff!" },
];

/** Moose timing for a fanfare, in milliseconds (also used when the sound is muted). */
export const fanfareTiming = (id: FanfareId) => ({
  poseMs: Math.round(SCORES[id].poseAt * 1000),
  lengthMs: Math.round(SCORES[id].length * 1000),
});

const KEY = "spin-fanfare";
const LAST_KEY = "spin-fanfare-last";
const IDS = FANFARES.map((f) => f.id);
const isId = (v: unknown): v is FanfareId => IDS.includes(v as FanfareId);

const store = {
  get(key: string) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private mode: just not remembered */
    }
  },
};

/** The family's pick on this device; "Surprise me!" until they choose one. */
export function chosenFanfare(): FanfareChoice {
  const v = store.get(KEY);
  return isId(v) ? v : "surprise";
}
export function chooseFanfare(choice: FanfareChoice) {
  store.set(KEY, choice);
}

let lastPlayed: FanfareId | null = null;
/**
 * The fanfare to play for this spin. "Surprise me!" picks at random from all six, never the same as
 * the one before (remembered on this device, so not even after closing the app).
 */
export function resolveFanfare(choice: FanfareChoice): FanfareId {
  if (choice !== "surprise") return choice;
  const before = lastPlayed ?? (isId(store.get(LAST_KEY)) ? (store.get(LAST_KEY) as FanfareId) : null);
  const options = IDS.filter((id) => id !== before);
  const id = options[Math.floor(Math.random() * options.length)];
  lastPlayed = id;
  store.set(LAST_KEY, id);
  return id;
}

export const fanfareName = (id: FanfareId) => FANFARES.find((f) => f.id === id)?.name ?? id;

let noiseBuffer: AudioBuffer | null = null;
/** One second of white noise, made once and reused for every drum hit. */
function noise(c: AudioContext) {
  if (noiseBuffer) return noiseBuffer;
  const b = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const data = b.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return (noiseBuffer = b);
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
    if (note.v === "noise" || note.v === "whoosh") {
      // Drums and whooshes: filtered noise
      const src = c.createBufferSource();
      src.buffer = noise(c);
      src.loop = true;
      const f = c.createBiquadFilter();
      const g = c.createGain();
      if (note.v === "noise") {
        f.type = note.hz && note.hz >= 6000 ? "highpass" : "bandpass";
        f.frequency.value = note.hz ?? 1800;
        f.Q.value = 0.9;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(note.g, t + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, end);
      } else {
        // Rising whoosh: the filter sweeps up while it swells, then fades
        f.type = "bandpass";
        f.Q.value = 2.5;
        f.frequency.setValueAtTime(hz(note.m), t);
        f.frequency.exponentialRampToValueAtTime(hz(note.to ?? note.m + 36), end);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(note.g, t + note.d * 0.8);
        g.gain.exponentialRampToValueAtTime(0.0001, end + 0.15);
      }
      src.connect(f).connect(g).connect(bus);
      src.start(t, Math.random() * 0.5);
      src.stop(end + 0.2);
      continue;
    }
    if (note.v === "kick") {
      // A thump: a sine that drops quickly in pitch
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(note.g, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.15, note.d));
      o.connect(g).connect(bus);
      o.start(t);
      o.stop(t + Math.max(0.15, note.d) + 0.05);
      continue;
    }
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