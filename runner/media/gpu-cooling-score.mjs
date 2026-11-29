import { coolingTimeline } from './gpu-cooling-timeline.mjs';

const tau = 2 * Math.PI;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const clamp = (value) => Math.max(0, Math.min(1, value));
const sine = (cycles) => Math.sin(tau * cycles);

// The original tune starts in D minor. Its repeated A–D–F–E figure changes to F♯
// as the cooler reassembles. Fractional positions are beats on the shot's local clock.
const call = [
  [0, 69, 0.48],
  [0.72, 74, 0.65],
  [1.5, 77, 0.9],
  [2.75, 76, 0.76]
];
const answer = [
  [0.25, 74, 0.46],
  [1, 72, 0.63],
  [1.75, 69, 1.08]
];
const brightCall = call.map(([at, note, length]) => [at, note === 77 ? 78 : note, length]);
const sections = [
  { event: 'load-hit', beats: 4, bass: 38, chord: [53, 57, 60], tune: call },
  { event: 'latch', beats: 3, bass: 34, chord: [53, 57, 62], tune: [] },
  { event: 'contact', beats: 5, bass: 38, chord: [53, 57, 64], tune: call },
  {
    event: 'boil',
    beats: 6,
    bass: 31,
    chord: [53, 58, 62],
    tune: [
      [1.5, 67, 0.46],
      [2.25, 70, 0.52],
      [3, 74, 1.3],
      [4.75, 72, 0.55]
    ]
  },
  {
    event: 'vapor',
    beats: 5,
    bass: 33,
    chord: [55, 61, 64],
    tune: [
      [0, 69, 0.5],
      [0.75, 73, 0.75],
      [1.5, 76, 0.9],
      [3, 79, 1.1]
    ]
  },
  { event: 'condense', beats: 5, bass: 34, chord: [53, 57, 62], tune: [] },
  { event: 'wick', beats: 4, bass: 38, chord: [53, 57, 64], tune: answer },
  {
    event: 'fins',
    beats: 4,
    bass: 31,
    chord: [55, 59, 62],
    tune: [
      [0, 71, 0.48],
      [0.75, 74, 0.75],
      [1.5, 79, 0.85],
      [2.75, 78, 0.68]
    ]
  },
  { event: 'air', beats: 6, bass: 36, chord: [52, 55, 62], tune: [...call, [4, 72, 0.45], [4.75, 74, 0.63]] },
  {
    event: 'latch-back',
    beats: 4,
    bass: 33,
    chord: [52, 55, 61],
    tune: [
      [0.5, 69, 0.4],
      [1, 73, 0.45],
      [1.75, 76, 0.7]
    ]
  },
  { event: 'fan-catch', beats: 6, bass: 38, chord: [54, 57, 64], tune: [...brightCall, [4, 81, 0.74]] },
  { event: 'resolve', beats: 3, bass: 38, chord: [54, 59, 64], tune: [[0, 74, 2.45]] }
];

function coolingArrangement(timeline) {
  const first = new Map();
  for (const cue of timeline.cues) if (!first.has(cue.event)) first.set(cue.event, cue.at);
  return sections.map((section, i) => {
    const at = first.get(section.event);
    const end = first.get(sections[i + 1]?.event) ?? timeline.duration;
    return { ...section, at, end, beat: (end - at) / section.beats };
  });
}

// Pickups and tail releases stay at their source positions when exporting a trim.
function paint(span, at, length, synth) {
  const origin = Math.round(at * span.rate);
  const samples = Math.round(length * span.rate);
  const lo = Math.max(0, span.first - origin),
    hi = Math.min(samples, span.first + span.mid.length - origin);
  for (let i = lo; i < hi; i++) {
    const value = synth(i / span.rate, i, samples);
    const target = origin + i - span.first;
    span.mid[target] += value;
    if (span.side && span.pan) span.side[target] += span.pan * value;
  }
}
function note(span, at, duration, midi, type, gain, pan) {
  const f = hz(midi),
    tail = type === 'lead' ? 0.24 : type === 'bass' ? 0.09 : 0.16;
  span.pan = pan;
  paint(span, at, duration + tail, (t) => {
    const release = Math.exp((-5 * Math.max(0, t - duration)) / tail);
    if (type === 'lead') {
      // A felt-struck tine with a soft reed behind it. The strike and the sung body have separate envelopes.
      const bend = 0.0032 * Math.exp(-15 * t),
        vibrato = 0.026 * sine(5.4 * t) * clamp(4 * t);
      const phase = f * t + bend + vibrato;
      const body =
        0.76 * sine(phase) + 0.24 * sine(2 * phase) + 0.12 * sine(3 * phase) + 0.058 * sine(5 * phase);
      const mallet =
        Math.exp(-10 * t) *
        (0.25 * sine(2.012 * f * t) + 0.19 * sine(3.99 * f * t) + 0.07 * sine(6.02 * f * t));
      return gain * release * clamp(t / 0.007) * ((0.55 + 0.45 * Math.exp(-5 * t)) * body + mallet);
    }
    if (type === 'bass') {
      const phase = f * t + 0.028 * (1 - Math.exp(-33 * t));
      return (
        gain *
        release *
        clamp(t / 0.017) *
        (0.77 + 0.23 * Math.exp(-5 * t)) *
        (sine(phase) +
          0.44 * sine(2 * phase) +
          (0.16 + 0.12 * Math.exp(-8 * t)) * sine(3 * phase) +
          0.055 * sine(5 * phase))
      );
    }
    const phase = f * t + 0.019 * sine(3.3 * t);
    const body = 0.76 * sine(phase) + 0.22 * sine(2 * phase) + 0.095 * sine(3 * phase);
    return gain * release * clamp(t / 0.085) * (0.7 + 0.3 * Math.exp(-3 * t)) * body;
  });
}
function noiseGenerator(seed) {
  let state = seed | 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) | 0;
    return (state >>> 0) / 2147483648 - 1;
  };
}
function drum(span, at, kind, gain, pan, seed) {
  const duration = kind === 'kick' ? 0.25 : kind === 'brush' ? 0.18 : 0.062;
  const random = noiseGenerator(seed),
    first = Math.round(at * span.rate);
  let low = 0,
    high = 0;
  // Reconstruct filter history if a trimmed export starts inside this transient.
  for (let i = 0; i < Math.min(Math.round(duration * span.rate), Math.max(0, span.first - first)); i++) {
    const n = random();
    low += 0.12 * (n - low);
    high += 0.59 * (n - high);
  }
  span.pan = pan;
  paint(span, at, duration, (t) => {
    const n = random();
    low += 0.12 * (n - low);
    high += 0.59 * (n - high);
    const sample =
      kind === 'kick'
        ? sine(48 * t + 1.9 * (1 - Math.exp(-28 * t))) * Math.exp(-15 * t)
        : kind === 'brush'
          ? (1.15 * (high - low) + 0.35 * sine(164 * t) * Math.exp(-22 * t)) * Math.exp(-27 * t)
          : (0.33 * (n - high) + 0.4 * (high - low)) * Math.exp(-85 * t);
    return gain * clamp(t / 0.0018) * sample;
  });
}

export function renderCoolingScore(plan, rate, start, frames, side) {
  const timeline = coolingTimeline(plan),
    arrangement = coolingArrangement(timeline);
  const mid = new Float32Array(frames),
    span = { mid, side, rate, first: Math.round(start * rate), pan: 0 };
  for (const [s, section] of arrangement.entries()) {
    const { at, end, beat, beats, bass, chord, tune } = section;
    const physicalBreak = section.event === 'latch' || section.event === 'condense';
    const payoff = section.event === 'resolve';
    // The shroud lift and first condensed drop solo their material sound; the band re-enters underneath.
    const entry = physicalBreak ? 0.92 * beat : 0,
      spanSeconds = end - at;
    note(span, at + entry, (spanSeconds - entry) * (payoff ? 0.88 : 0.72), bass, 'bass', 0.232, 0);
    if (!payoff) {
      note(span, at + beat * (beats - 1.23), beat * 0.9, bass + 7, 'bass', 0.18, 0);
      if (s >= 5 && !physicalBreak)
        note(span, at + beat * (beats - 0.42), beat * 0.31, bass + 12, 'bass', 0.145, 0);
    }
    // A warm tenor pedal carries the harmony underneath the isolated foreground attacks.
    note(
      span,
      at + entry + 0.03,
      (spanSeconds - entry) * 0.91,
      bass + 24,
      'keys',
      physicalBreak ? 0.039 : 0.074,
      -0.12
    );
    chord.forEach((m, i) => {
      note(
        span,
        at + entry + 0.014 * i,
        (spanSeconds - entry) * (payoff ? 0.92 : 0.82),
        m,
        'keys',
        physicalBreak ? 0.036 : 0.066,
        [-0.36, 0.31, 0.16][i]
      );
      if (s >= 4 && !physicalBreak && !payoff)
        note(
          span,
          at + beat * (beats - 1.38) + 0.009 * i,
          beat * 0.72,
          m + 12,
          'keys',
          0.031,
          [0.24, -0.29, 0.1][i]
        );
    });
    for (const [i, [pos, pitch, length]] of tune.entries()) {
      const when = at + pos * beat,
        hold = length * beat,
        gain = (i === 0 || i === 2 ? 0.173 : 0.145) * (payoff ? 1.15 : 1);
      note(span, when, hold, pitch, 'lead', gain, i % 2 ? 0.09 : -0.09);
      note(span, when + 0.124, hold * 0.85, pitch, 'lead', gain * 0.13, i % 2 ? -0.67 : 0.67);
    }
    for (let b = 0; b < beats && !payoff; b++) {
      if (physicalBreak && b < 2) continue;
      const time = at + b * beat,
        seed = 311 + 61 * s + 17 * b;
      if (b % 2 === 0) drum(span, time, 'kick', b === 0 ? 0.3 : 0.223, 0, seed);
      else drum(span, time + 0.017 * beat, 'brush', s < 3 ? 0.14 : 0.2, -0.12, seed);
      if (s >= 2) drum(span, time + beat * 0.53, 'stick', 0.105, 0.3, seed + 20);
      if (s >= 7 && (b % 2 || s >= 10)) drum(span, time + beat * 0.79, 'stick', 0.089, -0.33, seed + 27);
    }
  }
  const reveals = ['latch', 'contact', 'condense', 'fan-catch', 'resolve'];
  for (const name of reveals) {
    const t = timeline.cues.find((cue) => cue.event === name)?.at;
    if (!Number.isFinite(t)) continue;
    const before = Math.min(0.2, (0.16 * timeline.duration) / 28.125),
      after = name === 'condense' || name === 'latch' ? 0.31 : 0.047;
    const lo = Math.max(0, Math.floor((t - before - start) * rate)),
      hi = Math.min(frames, Math.ceil((t + after - start) * rate));
    for (let i = lo; i < hi; i++) {
      const dt = (span.first + i) / rate - t;
      const envelope =
        dt < 0
          ? 0.16 + 0.84 * clamp(-dt / before) ** 1.3
          : name === 'condense' || name === 'latch'
            ? 0.2 + 0.8 * clamp(dt / after)
            : 0.72 + 0.28 * clamp(dt / after);
      mid[i] *= envelope;
      if (side) side[i] *= envelope;
    }
  }
  return mid;
}

const physical = {
  'load-hit': ['fan', 1.92, 0.28, 65],
  'temp-step': ['expansion', 0.105, 0.094, 345],
  latch: ['steel', 0.23, 0.41, 740],
  lift: ['slide', 0.93, 0.38, 590],
  contact: ['plate', 0.34, 0.39, 244],
  'heat-pulse': ['thermal', 0.35, 0.12, 116],
  boil: ['boil', 1.05, 0.23, 720],
  bubble: ['bubble', 0.18, 0.16, 425],
  vapor: ['vapor', 0.73, 0.24, 970],
  condense: ['condense', 0.52, 0.32, 700],
  drop: ['drop', 0.19, 0.21, 830],
  wick: ['wick', 0.38, 0.14, 470],
  fins: ['fin', 0.39, 0.235, 604],
  air: ['air', 0.64, 0.28, 356],
  'latch-back': ['steel', 0.22, 0.3, 590],
  'fan-catch': ['fan', 1.44, 0.32, 83],
  cool: ['breeze', 0.5, 0.17, 290],
  resolve: ['settle', 0.48, 0.22, 188],
  loop: ['breeze', 0.7, 0.11, 270]
};
export function coolingFoley(plan, mode) {
  const { duration, cues } = coolingTimeline(plan);
  return cues.flatMap(({ event, at, index, frame }) => {
    const spec = physical[event];
    if (!spec) return [];
    const [kind, length, gain, pitch] = spec;
    return [
      {
        cooling: true,
        event,
        at,
        index,
        frame,
        kind,
        length: Math.min(length, duration - at),
        gain: gain * (mode === 'narration' ? 0.49 : 1),
        pitch: pitch * (1 + 0.047 * index),
        seed: 1 + Math.round(at * 4817)
      }
    ];
  });
}

export function mixCoolingFoley(pcm, cue, rate, first) {
  const origin = Math.round(cue.at * rate),
    total = Math.ceil(cue.length * rate);
  const lo = Math.max(0, first - origin),
    hi = Math.min(total, first + pcm.length - origin);
  if (lo >= hi) return;
  const random = noiseGenerator(cue.seed),
    { kind, pitch: f } = cue;
  let low = 0,
    mid = 0,
    rotorPhase = 0,
    previous = 0,
    band = 0;
  for (let i = 0; i < hi; i++) {
    const t = i / rate,
      x = t / cue.length,
      n = random(),
      sweep = 1 + 0.48 * Math.sin(Math.PI * x);
    low += 0.045 * (n - low);
    mid += 0.29 * (n - mid);
    const noise = mid - low;
    // Two-pole bandpass sliding with the direction of vapor/air, no sampled audio.
    const center = f * (kind === 'condense' ? 1.65 - 0.85 * x : 0.75 + 0.72 * x);
    const step = 2 * Math.sin((Math.PI * Math.min(rate * 0.13, center)) / rate);
    previous += step * band;
    band += step * (n - previous - 0.72 * band);
    rotorPhase += (f * (kind === 'fan' ? 0.53 + 0.6 * (1 - Math.exp(-3.5 * t)) : 1)) / rate;
    if (i < lo) continue;
    let v;
    if (kind === 'fan') {
      v =
        (0.58 * sine(rotorPhase) +
          0.21 * sine(3 * rotorPhase) +
          (0.6 + 0.37 * sine(rotorPhase * 0.43)) * noise +
          0.1 * band) *
        Math.sin(Math.PI * x) ** 0.52;
      if (cue.event === 'load-hit') v += 0.7 * Math.exp(-t * 18) * sine(77 * t + 1.6 * (1 - Math.exp(-18 * t)));
    } else if (
      kind === 'steel' ||
      kind === 'fin' ||
      kind === 'plate' ||
      kind === 'expansion' ||
      kind === 'settle'
    ) {
      const fin = kind === 'fin',
        ring = fin ? 14 : kind === 'plate' ? 24 : 37;
      v =
        (0.64 * sine(f * t) + 0.28 * sine(f * 2.73 * t) + 0.16 * sine(f * 4.14 * t)) * Math.exp(-ring * t) +
        (0.78 * noise + 0.2 * n) * Math.exp(-95 * t);
      if (kind === 'plate' || kind === 'settle') v += 0.62 * sine(f * 0.37 * t) * Math.exp(-12 * t);
      if (kind === 'steel' && t > 0.032) v += 0.46 * sine(f * 0.72 * (t - 0.032)) * Math.exp(-82 * (t - 0.032));
    } else if (kind === 'bubble' || kind === 'drop' || kind === 'condense') {
      const speed = kind === 'bubble' ? 24 : 15;
      v =
        (0.64 * sine(f * 0.61 * t + ((f * 0.55) / speed) * (1 - Math.exp(-speed * t))) + 0.32 * band) *
        Math.exp(-19 * t);
      if (kind === 'condense') v += 0.78 * band * Math.exp(-6 * t);
    } else if (kind === 'thermal')
      v = (0.54 * sine(f * t - 0.9 * (1 - Math.exp(-9 * t))) + 0.2 * band) * Math.sin(Math.PI * x) ** 1.5;
    else {
      const texture =
        kind === 'slide'
          ? (0.5 + 0.5 * sine(16 * t + 1.9 * t * t) ** 2) * sweep
          : kind === 'boil'
            ? 0.42 + 0.57 * sine(21 * t + 3 * sine(2 * t)) ** 2
            : 1;
      v =
        (noise * (kind === 'air' ? 0.93 : 0.63) + band * (kind === 'slide' ? 1.22 : 0.94) + 0.23 * low) *
        texture *
        Math.sin(Math.PI * x) ** 0.64;
    }
    pcm[origin + i - first] += cue.gain * v * clamp(t / 0.0017) * clamp((cue.length - t) / 0.009);
  }
}
