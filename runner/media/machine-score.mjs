// An original instrumental and synchronized Foley for the physical GPU cutaway.
// Only the source's broad spectral and level measurements guide the mix.
import { createCueSheet } from './editor-cues.mjs';

const tau = 2 * Math.PI;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const dbGain = (db) => 10 ** (db / 20);
export const machineTreatment = (plan) =>
  plan.visualTreatment === 'machine-cutaway' && plan.diagram === 'gpu-parallel-lanes';

const effects = {
  hook: ['fan-start', 0.85, 0.13],
  'cooler-unlatch': ['steel-catch', 0.17, 0.32],
  'cooler-lift': ['fin-slide', 0.46, 0.19],
  'packet-launch': ['board-pass', 0.36, 0.2],
  'lane-ignite': ['board-pass', 0.12, 0.1],
  compute: ['power-step', 0.2, 0.19],
  'output-write': ['terminal', 0.08, 0.11],
  'pixel-reveal': ['screen-open', 0.48, 0.19],
  resolve: ['fan-settle', 0.46, 0.075]
};

export function cutawayFoley(cues, mode, duration) {
  const planned = cues.flatMap((c, i) => {
    const spec = effects[c.event];
    if (!spec) return [];
    const [kind, length, gain] = spec;
    return [
      {
        at: c.at,
        event: c.event,
        frame: c.frame,
        index: c.index,
        kind,
        machine: true,
        length: Math.min(length, duration - c.at),
        gain: gain * (mode === 'narration' ? 0.55 : 1),
        seed: 7919 * (i + 1) + 13
      }
    ];
  });
  const unlatch = planned.find((c) => c.event === 'cooler-unlatch');
  if (unlatch)
    planned.push({
      ...unlatch,
      kind: 'fan-coast',
      length: Math.min(1.9, duration - unlatch.at),
      gain: mode === 'narration' ? 0.1 : 0.19,
      seed: 919
    });
  return planned.sort((a, b) => a.at - b.at);
}

export function mixCutawayFoley(output, cue, rate, offset) {
  const origin = Math.round(cue.at * rate),
    size = Math.ceil(cue.length * rate);
  const begin = Math.max(0, offset - origin),
    end = Math.min(size, offset + output.length - origin);
  if (begin >= end) return;
  let random = cue.seed,
    low = 0,
    mid = 0;
  for (let i = 0; i < end; i++) {
    random = (Math.imul(1664525, random) + 1013904223) | 0;
    const noise = (random >>> 0) / 2147483648 - 1;
    low += 0.048 * (noise - low);
    mid += 0.46 * (noise - mid);
    if (i < begin) continue;
    const t = i / rate,
      u = i / size,
      band = mid - low,
      start = Math.min(1, t / 0.002),
      stop = Math.min(1, (size - i) / (rate * 0.012));
    let signal = 0;
    if (cue.kind === 'steel-catch') {
      // Two edges of a metal retaining clip meeting, with a short damped panel resonance.
      for (const [delay, strength] of [
        [0, 1],
        [0.022, 0.46]
      ]) {
        const age = t - delay;
        if (age < 0) continue;
        signal +=
          strength *
          (band * 2.7 * Math.exp(-age * 142) +
            (0.64 * Math.sin(tau * 416 * age) +
              0.37 * Math.sin(tau * 1109 * age) +
              0.17 * Math.sin(tau * 1841 * age)) *
              Math.exp(-age * 47));
      }
    } else if (cue.kind === 'fin-slide') {
      signal =
        (0.62 * low + 0.93 * band) *
          (0.25 + 0.75 * Math.sin(Math.PI * u)) *
          (0.62 + 0.38 * Math.cos(tau * (23 * t + 17 * t * t))) +
        0.48 * Math.sin(tau * 128 * t) * Math.exp(-t * 42);
    } else if (cue.kind === 'fan-coast' || cue.kind === 'board-pass') {
      const coast = cue.kind === 'fan-coast';
      // The fan coasts down; the short board hand-offs have a distinct, rising editorial sweep.
      const f0 = coast ? 144 : 117,
        sweep = coast ? -48 : 51;
      const phase = tau * (f0 * t + (0.5 * sweep * t * t) / cue.length);
      const envelope = coast ? Math.min(1, t / 0.055) * Math.exp(-u * 1.3) : Math.sin(Math.PI * u) ** 0.8;
      signal =
        envelope *
        (0.38 * Math.sin(phase) +
          0.26 * Math.sin(phase * 2) +
          0.2 * Math.sin(phase * 3) +
          0.14 * Math.sin(phase * 4) +
          0.08 * Math.sin(phase * 7) +
          band * (0.35 + 0.16 * Math.sin(phase / 5)));
    } else if (cue.kind === 'fan-start' || cue.kind === 'fan-settle') {
      const opening = cue.kind === 'fan-start',
        blade = tau * (opening ? 34 * t + 61 * t * t : 96 * t - 24 * t * t);
      signal =
        Math.sin(Math.PI * u) ** 0.8 *
        (low * 0.9 +
          (0.22 + 0.12 * Math.sin(blade)) * band +
          0.25 * Math.sin(blade) +
          0.14 * Math.sin(2 * blade));
    } else if (cue.kind === 'terminal' || cue.kind === 'power-step') {
      const power = cue.kind === 'power-step',
        pitch = power ? 82 : 181;
      signal =
        (0.61 * Math.sin(tau * (pitch * t + 0.43 * (1 - Math.exp(-45 * t)))) + 0.44 * band) *
        Math.exp(-t * (power ? 22 : 48));
    } else {
      const screen = cue.kind === 'screen-open';
      signal =
        (0.65 * low + 0.42 * band) * Math.exp(-t * (screen ? 7 : 17)) +
        (screen ? 0.42 : 0.32) *
          Math.sin(tau * ((screen ? 70 : 143) * t + 0.26 * (1 - Math.exp(-30 * t)))) *
          Math.exp(-t * (screen ? 10 : 29));
    }
    output[origin + i - offset] += signal * cue.gain * start * stop;
  }
}

function notesFor(plan, sheet) {
  const grid = sheet.clock.stepFrames,
    fps = sheet.fps,
    notes = [];
  const reveal = sheet.cues.find((c) => c.event === 'pixel-reveal')?.at ?? sheet.duration * 0.935;
  const note = (kind, at, length, midi, level, pan = 0, pulse = 0) => {
    if (at < 0 || at >= sheet.duration || length <= 0) return;
    notes.push({
      kind,
      at,
      length: Math.min(length, sheet.duration - at),
      frequency: hz(midi),
      level,
      pan,
      pulse,
      seed: 0x125fd + notes.length * 6659
    });
  };
  const second = (tick) => grid[tick] / fps;
  // Inversions keep common tones across cuts. Long organ and electric-piano notes carry the
  // body of the score while syncopated bass and a laid-back backbeat supply its pulse.
  const harmony = [
    { bass: 37, keys: [49, 56, 59, 63, 68], top: 68 },
    { bass: 34, keys: [49, 53, 56, 61, 65], top: 65 },
    { bass: 39, keys: [51, 54, 58, 61, 65], top: 66 },
    { bass: 32, keys: [48, 54, 56, 61, 63], top: 63 }
  ];
  for (let tick = 0; tick + 18 < grid.length && second(tick) < reveal - 0.12; tick += 16) {
    const at = second(tick),
      bar = tick / 16,
      fraction = at / sheet.duration;
    const beat = (second(tick + 16) - at) / 4;
    const chord = harmony[Math.floor(bar / 2) % 4],
      body = chord.keys;
    const finish = Math.min(reveal - 0.13, second(tick + 16) + 0.3);
    // One wide, continuous harmonic room; never re-articulate every picture cue.
    for (const [i, pitch] of body.entries()) {
      note('organ', at, finish - at, pitch, i === 0 ? 0.08 : 0.071, [-0.5, 0.3, -0.25, 0.55, 0.06][i]);
    }
    // Reed-register harmonics and a quiet moving air bed keep antiphonal gaps textured.
    note('pedal', at, finish - at, chord.bass, 0.074);
    const reedLength = finish - at - beat * (bar % 2 ? 0.9 : 0.34);
    note('reed', at, reedLength, body[3] + 12, 0.18, -0.24, beat);
    note('reed', at, reedLength, body[2] + 12, 0.15, 0.31, beat);
    note('air-bed', at, finish - at, 0, 0.063, bar % 2 ? 0.33 : -0.33, beat);
    for (const k of fraction < 0.28 ? [0, 10] : [0, 7, 12]) {
      for (const [i, pitch] of body.slice(1).entries()) {
        const pos = second(tick + k) + i * 0.009;
        note(
          'tines',
          pos,
          Math.min(reveal - 0.12 - pos, beat * (k ? 1.4 : 2.8)),
          pitch,
          0.1 / (1 + 0.055 * i),
          [-0.35, 0.26, -0.12, 0.42][i]
        );
      }
    }
    for (const [k, deg, width] of fraction < 0.28
      ? [
          [0, 0, 6],
          [7, 0, 3],
          [11, 7, 4]
        ]
      : [
          [0, 0, 4],
          [5, 0, 2],
          [8, 0, 4],
          [13, 7, 2]
        ]) {
      const pos = second(tick + k);
      note(
        'bass',
        pos,
        Math.min(reveal - 0.12 - pos, second(tick + k + width) - pos),
        chord.bass + deg,
        0.57
      );
    }
    for (const k of fraction > 0.6 ? [0, 6, 10, 14] : [0, 7, 10])
      note('kick', second(tick + k), 0.26, 0, k === 0 ? 0.59 : 0.4);
    for (const k of [4, 12]) {
      const pos = second(tick + k) + 0.009;
      note('brush', pos, 0.2, 0, k === 12 ? 0.38 : 0.31, -0.08);
      if (fraction > 0.4) note('room', pos + 0.036, 0.12, 0, 0.12, 0.48);
    }
    for (let k = 0; k < 16; k += fraction < 0.25 ? 4 : 2)
      note('shaker', second(tick + k) + 0.012, 0.09, 0, k % 4 === 2 ? 0.17 : 0.1, k % 4 ? 0.42 : -0.29);
    if (fraction > 0.68)
      for (const k of [7, 15]) note('shaker', second(tick + k) + 0.01, 0.047, 0, 0.095, -0.43);
    // A low, bowed answer becomes a sustained rising line as the camera approaches the die.
    if (bar % 2 || fraction > 0.45) {
      const pos = second(tick + 5);
      note(
        'bow',
        pos,
        Math.min(reveal - 0.13 - pos, 2.5 * beat),
        chord.top - 12 + (fraction > 0.67 ? 7 : 0),
        0.17,
        0.18
      );
    }
  }
  // The monitor gets a voiced harmonic release with a third and sixth, not a one-note notification.
  const remaining = sheet.duration - reveal;
  note('kick', reveal, 0.32, 0, 0.57);
  note('bass', reveal, Math.min(remaining, 1.15), 37, 0.72);
  for (const [i, pitch] of [49, 56, 61, 65, 68, 70].entries()) {
    note('tines', reveal + i * 0.009, remaining - i * 0.009, pitch, i < 3 ? 0.22 : 0.15, (i - 2.5) * 0.19);
    note('organ', reveal, remaining, pitch, 0.11, (2.5 - i) * 0.16);
  }
  note('reed', reveal, remaining, 77, 0.13, 0.3);
  note('air-bed', reveal, remaining, 0, 0.04, -0.2);
  note('bow', reveal + 0.06, remaining - 0.06, 73, 0.2, -0.12);
  return { notes, reveal };
}

function addVoice(n, rate, left, right) {
  const first = Math.round(n.at * rate),
    size = Math.min(left.length - first, Math.ceil(n.length * rate));
  let seed = n.seed,
    low = 0,
    bright = 0;
  const l = n.level * Math.sqrt(1 - n.pan),
    r = n.level * Math.sqrt(1 + n.pan);
  for (let i = 0; i < size; i++) {
    const t = i / rate,
      p = tau * n.frequency * t;
    seed = (Math.imul(1664525, seed) + 1013904223) | 0;
    const noise = (seed >>> 0) / 2147483648 - 1;
    low += 0.053 * (noise - low);
    bright += 0.54 * (noise - bright);
    const band = bright - low,
      tail = (size - i) / rate;
    let x = 0;
    if (n.kind === 'organ') {
      const envelope = Math.min(1, t / 0.1, tail / 0.17) * (0.93 + 0.07 * Math.sin(tau * 2.2 * t + n.pan));
      x =
        (0.72 * Math.sin(p) +
          0.3 * Math.sin(2.002 * p) +
          0.22 * Math.sin(2.997 * p) +
          0.14 * Math.sin(4.012 * p) +
          0.075 * Math.sin(6.007 * p)) *
        envelope;
    } else if (n.kind === 'pedal') {
      x = Math.sin(p) * Math.min(1, t / 0.035, tail / 0.09);
    } else if (n.kind === 'reed') {
      const v = p + 0.1 * Math.sin(tau * 3.4 * t + n.pan);
      x =
        (0.44 * Math.sin(v) +
          0.3 * Math.sin(2.008 * v) +
          0.27 * Math.sin(3 * v) +
          0.24 * Math.sin(4.004 * v) +
          0.16 * Math.sin(5.01 * v) +
          0.12 * Math.sin(6 * v) +
          0.08 * Math.sin(7 * v)) *
        Math.min(1, t / 0.11, tail / 0.13) *
        (n.pulse ? 0.7 + 0.3 * Math.cos((tau * t) / n.pulse) : 1);
    } else if (n.kind === 'air-bed') {
      x =
        (0.62 * band + 0.29 * (noise - bright)) *
        Math.min(1, t / 0.1, tail / 0.14) *
        (n.pulse ? 0.64 + 0.36 * Math.sin((tau * t) / n.pulse) : 0.84);
    } else if (n.kind === 'tines') {
      const strike = 0.72 * Math.exp(-4.6 * t);
      x =
        (Math.sin(p + strike * Math.sin(2.001 * p)) +
          0.21 * Math.sin(2.006 * p) * Math.exp(-1.2 * t) +
          0.09 * Math.sin(7.01 * p) * Math.exp(-11 * t)) *
        Math.exp(-t * 1.9) *
        Math.min(1, t / 0.009, tail / 0.1);
    } else if (n.kind === 'bow') {
      const v = p + 0.18 * Math.sin(tau * 4.65 * t) * Math.min(1, t / 0.22);
      x =
        (0.63 * Math.sin(v) +
          0.34 * Math.sin(2 * v + 0.15) +
          0.24 * Math.sin(3 * v) +
          0.14 * Math.sin(4 * v) +
          0.065 * Math.sin(5 * v)) *
        Math.min(1, t / 0.19, tail / 0.17) *
        (0.92 + 0.08 * Math.sin(tau * t * 1.2));
    } else if (n.kind === 'bass') {
      x =
        (0.88 * Math.sin(p) +
          0.29 * Math.sin(2 * p + 0.12) +
          0.17 * Math.sin(3 * p) +
          0.12 * Math.sin(4 * p) * Math.exp(-4 * t) +
          0.1 * Math.sin(5 * p) * Math.exp(-6 * t)) *
        (0.5 + 0.5 * Math.exp(-3.4 * t)) *
        Math.min(1, t / 0.008, tail / 0.052);
    } else if (n.kind === 'kick') {
      x =
        (0.9 * Math.sin(tau * (51 * t + 1.0 * (1 - Math.exp(-36 * t)))) * Math.exp(-15 * t) +
          0.52 * band * Math.exp(-150 * t)) *
        Math.min(1, t / 0.002, tail / 0.025);
    } else if (n.kind === 'brush' || n.kind === 'room') {
      const room = n.kind === 'room';
      x =
        ((0.93 * band + 0.26 * low) * Math.exp(-t * (room ? 21 : 24)) +
          (room ? 0 : 0.35) *
            Math.sin(tau * (172 * t + 0.16 * (1 - Math.exp(-35 * t)))) *
            Math.exp(-29 * t)) *
        Math.min(1, t / 0.003, tail / 0.016);
    } else
      x = (1.18 * (noise - bright) + 0.48 * band) * Math.exp(-t * 39) * Math.min(1, t / 0.008, tail / 0.016);
    left[first + i] += l * x;
    right[first + i] += r * x;
  }
}

// Broad equal-loudness corrections, adapted within a small range to the supplied mix.
function peakingBand(samples, rate, hz, gainDb, q) {
  const w = (tau * hz) / rate,
    a = 10 ** (gainDb / 40),
    alpha = Math.sin(w) / (2 * q),
    a0 = 1 + alpha / a;
  const b0 = (1 + alpha * a) / a0,
    b1 = (-2 * Math.cos(w)) / a0,
    b2 = (1 - alpha * a) / a0,
    a2 = (1 - alpha / a) / a0;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i],
      y = b0 * x + b1 * x1 + b2 * x2 - b1 * y1 - a2 * y2;
    samples[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
}
export function renderCutawayScore(plan, rate, start, count, side) {
  const sheet = createCueSheet(plan),
    full = Math.ceil(sheet.duration * rate);
  const left = new Float32Array(full),
    right = new Float32Array(full);
  const { notes, reveal } = notesFor(plan, sheet);
  for (const n of notes) addVoice(n, rate, left, right);
  const profile = plan.formatMapping?.audioEvidence?.musicProfile;
  for (const channel of [left, right]) {
    peakingBand(channel, rate, 195, -3.1, 0.97);
    const presenceDb = clamp(2.25 + 1.4 * Math.log2((profile?.brightnessHz || 320) / 232), 0.8, 5.0);
    peakingBand(channel, rate, Math.min(1730, rate * 0.18), presenceDb, 0.81);
  }
  const levels = (profile?.levelCurve || []).filter(
    (p) => Number.isFinite(p.at) && Number.isFinite(p.levelDb)
  );
  const referenceLength = plan.formatMapping?.sourceDuration || sheet.duration;
  const ordered = levels.map((p) => p.levelDb).sort((a, b) => a - b);
  const refDb = ordered[Math.floor(ordered.length / 2)] ?? -16;
  let energy = 0,
    point = 0;
  for (let i = 0; i < full; i++) {
    const t = i / rate,
      ref = (t * referenceLength) / sheet.duration;
    while (point + 1 < levels.length && levels[point + 1].at < ref) point++;
    const a = levels[point],
      b = levels[point + 1] || a;
    const level = a
      ? a.levelDb + (b.levelDb - a.levelDb) * clamp((ref - a.at) / (b.at - a.at || 1), 0, 1)
      : refDb;
    let gain = dbGain(clamp((level - refDb) * 0.55, -6, 3));
    // Enter on the fan's room tone instead of striking a full-amplitude downbeat at the edit edge.
    const entrance = clamp((t - 0.032) / 0.12, 0, 1);
    gain *= entrance * entrance * (3 - 2 * entrance);
    // Leave a short breath for the monitor, while maintaining the rolling bed through smaller contacts.
    if (t >= reveal - 0.15 && t < reveal) gain *= 1 - 0.72 * Math.min(1, (t - reveal + 0.15) / 0.06);
    left[i] *= gain;
    right[i] *= gain;
    energy += (left[i] ** 2 + right[i] ** 2) * 0.5;
  }
  const master = dbGain(clamp(refDb, -19, -15.4)) / Math.sqrt(energy / Math.max(1, full) || 1);
  const out = new Float32Array(count),
    offset = Math.round(start * rate);
  // Soft saturation provides recording headroom while preserving the bass attack.
  const shape = (x) =>
    Math.abs(x) < 0.66 ? x : Math.sign(x) * (0.66 + 0.2 * Math.tanh((Math.abs(x) - 0.66) / 0.2));
  for (let i = 0; i < count; i++) {
    const l = shape((left[offset + i] || 0) * master),
      r = shape((right[offset + i] || 0) * master);
    out[i] = (l + r) * 0.5;
    if (side) side[i] = (l - r) * 0.5;
  }
  return out;
}
