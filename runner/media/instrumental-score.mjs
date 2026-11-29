import { createCueSheet } from './editor-cues.mjs';
// A newly composed electronic rhythm section. Source timings and broad mix measurements
// guide the arrangement. The notes, drums and transition sounds are synthesized here.
const tau = 2 * Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const noteHz = (n) => 440 * 2 ** ((n - 69) / 12);
const hash = (s) => [...s].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0, 11) >>> 0;

function groove(plan) {
  const source = plan.formatMapping?.audioEvidence || {};
  const profile = source.musicProfile || {};
  const duration = plan.scenes.reduce((n, s) => n + s.duration, 0);
  const scale = duration / (plan.formatMapping?.sourceDuration || source.duration || duration);
  const gpu = plan.diagram === 'gpu-parallel-lanes',
    cpu = plan.diagram === 'cpu-instruction';
  const seed = hash([plan.diagram, plan.title, plan.handle].filter(Boolean).join(' '));
  const onsets = (source.onsets || [])
    .filter(Number.isFinite)
    .map((t) => t * scale)
    .sort((a, b) => a - b);
  let bpm =
    profile.pulseConfidence >= 0.72 &&
    Number.isFinite(profile.tempoBpm) &&
    profile.tempoBpm >= 35 &&
    profile.tempoBpm <= 260
      ? profile.tempoBpm / scale
      : null;
  if (!bpm) {
    // An original tempo remains available even when the source BPM is indeterminate.
    // Give nearby tempos a modest preference when they fit repeated measured spacings.
    const base = gpu ? 120 : cpu ? 112 : 96 + (seed % 20);
    const gaps = onsets
      .slice(1)
      .map((t, i) => t - onsets[i])
      .filter((n) => n >= 0.23 && n <= 1.2);
    let best = -Infinity;
    for (let candidate = base - 7; candidate <= base + 7; candidate++) {
      const quarter = 60 / candidate;
      const match = gaps.reduce((sum, gap) => {
        const steps = gap / (quarter / 2);
        return sum + Math.max(0, 1 - Math.abs(steps - Math.round(steps)) / 0.16);
      }, 0);
      const score = match - Math.abs(candidate - base) * 0.05;
      if (score > best) {
        best = score;
        bpm = candidate;
      }
    }
  }
  const levels = (profile.levelCurve || [])
    .filter((k) => Number.isFinite(k.at) && Number.isFinite(k.levelDb))
    .map((k) => ({ at: k.at * scale, db: k.levelDb }))
    .sort((a, b) => a.at - b.at);
  const db = levels.map((k) => k.db).sort((a, b) => a - b);
  return {
    duration,
    sheet: createCueSheet(plan),
    gpu,
    cpu,
    seed,
    onsets,
    levels,
    referenceDb: db[Math.floor(db.length * 0.8)] ?? -15.8,
    beat: 60 / clamp(bpm, 40, 230),
    bright: clamp((profile.brightnessHz ?? 1050) / 2400, 0.1, 1),
    tonal: clamp(profile.toneShare ?? 0.63, 0, 1)
  };
}

// Each tick is a sixteenth on the picture editor's clock. Early phrases leave space
// for the product reveal. Later bars subdivide the same pulse into a quick response.
function arrangeCueScore(g, sheet, add) {
  const frames = sheet.clock.stepFrames,
    fps = sheet.fps;
  const root = g.gpu ? 38 : 40;
  const chords = [0, -5, -2, -7],
    motif = [0, 7, 3, 10, 5, 12, 7, 3];
  const payoff = sheet.cues.find((c) => ['result-reveal', 'pixel-reveal'].includes(c.event));
  const final = sheet.cues.find((c) => c.event === 'resolve');
  const ending = final || payoff;
  function play(kind, tick, steps, pitch, gain, pan = 0, front = false) {
    if (frames[tick] == null || frames[tick + steps] == null) return;
    const frame = frames[tick],
      at = frame / fps;
    if (!front && payoff && frame >= payoff.frame - 5 && frame < payoff.frame) return;
    if (!front && ending && frame >= ending.frame - 3) return;
    // Space between the drum kit and the action makes a distinct tap legible on a phone speaker.
    const contact = !front && sheet.cues.some((c) => Math.abs(c.frame - frame) <= 1);
    add(kind, at, (frames[tick + steps] - frame) / fps, pitch, gain * (contact ? 0.48 : 1), pan);
  }
  for (let tick = 0; tick < frames.length - 16 && frames[tick] / fps < g.duration; tick++) {
    const step = tick % 16,
      bar = Math.floor(tick / 16);
    const fraction = frames[tick] / fps / g.duration;
    const early = fraction < 0.27,
      late = fraction > 0.69;
    const chord = root + chords[bar % 4];
    if (step === 0) play('foundation', tick, 16, chord, 0.24);
    if ((early ? [0, 10] : late ? [0, 6, 10, 14] : [0, 7, 10]).includes(step))
      play('kick', tick, 2, 0, step === 0 ? 0.77 : 0.55);
    if (step === 12 || (step === 4 && !early)) {
      play('snare', tick, 1, 0, 0.51, -0.09);
      play('clap', tick, 1, 0, 0.28, 0.28);
    }
    if (step % (early ? 4 : 2) === (early ? 2 : 0))
      play(
        'hat',
        tick,
        1,
        0,
        (step % 4 === 2 ? 0.15 : 0.1) * (0.8 + g.bright * 0.25),
        step % 4 ? 0.36 : -0.28
      );
    if ((!early && step % 4 === 3) || (late && step % 4 === 1))
      play('shaker', tick, 1, 0, late ? 0.072 : 0.055, step % 4 === 1 ? 0.48 : -0.4);
    if ((early ? [0, 7, 12] : late ? [0, 3, 6, 8, 11, 14] : [0, 6, 8, 13]).includes(step))
      play(
        'bass',
        tick,
        step % 8 === 0 ? 3 : 1,
        chord + (step === 6 || step === 7 ? 7 : step === 11 ? 12 : 0),
        step % 8 ? 0.42 : 0.54
      );
    if (step === 0 || (!early && step === 10))
      for (const [j, n] of [0, bar % 4 === 1 ? 4 : 3, 7, 10].entries())
        play(
          'keys',
          tick,
          step === 0 ? 5 : 2,
          chord + 24 + n,
          step === 0 ? 0.14 : 0.088,
          [-0.52, 0.4, -0.24, 0.58][j]
        );
    if ((early ? [9] : late ? [2, 5, 9, 13] : [3, 9]).includes(step)) {
      // When an action has the lead, let its pitched reply replace the repeating motif.
      const frame = frames[tick];
      if (!sheet.cues.some((c) => c.frame >= frame - 5 && c.frame <= frame + 2))
        play(
          'lead',
          tick,
          step === 9 ? 2 : 1,
          chord + 24 + motif[(bar * 3 + step) % motif.length],
          0.2,
          step > 8 ? 0.21 : -0.21
        );
    }
  }
  for (const c of sheet.cues) {
    if (c.tick == null) continue;
    if (c.event === 'cooler-unlatch') play('rim', c.tick, 1, root + 33, 0.28, -0.19, true);
    if (c.event === 'cooler-lift') {
      play('tom', c.tick, 2, root + 9, 0.37, -0.12, true);
      play('lead', c.tick + 2, 2, root + 31, 0.25, 0.28);
    }
    if (['lane-ignite', 'packet-launch', 'fetch', 'decode', 'register-read', 'compute'].includes(c.event)) {
      const degree = [0, 3, 7, 10][c.index % 4];
      play('lead', c.tick, 1, root + 24 + degree, 0.2, c.index % 2 ? 0.18 : -0.2, true);
      if (c.index === 0) play('keys', c.tick + 2, 2, root + 31, 0.18, 0.33);
    }
    if (['output-write', 'writeback'].includes(c.event))
      play('spark', c.tick, 1, root + 24 + [0, 5, 7, 12][c.index % 4], 0.34, (c.index - 1.5) * 0.2, true);
    if (c === payoff || c === final) {
      play('kick', c.tick, 3, 0, c === payoff ? 0.9 : 0.6, 0, true);
      for (const [j, n] of (c === payoff ? [0, 7, 15, 19] : [0, 7, 12]).entries())
        play('keys', c.tick, c === payoff ? 5 : 4, root + 12 + n, 0.24, (j - 1.5) * 0.22, true);
    }
  }
}

function arrange(plan, g) {
  const notes = [];
  function add(kind, at, duration, midi, gain, pan = 0) {
    if (at < 0 || at >= g.duration || duration <= 0) return;
    notes.push({
      kind,
      at,
      duration: Math.min(duration, g.duration - at),
      pitch: noteHz(midi),
      gain,
      pan,
      seed: (g.seed + Math.imul(notes.length + 1, 8191)) >>> 0
    });
  }
  if (g.sheet.cues.length) {
    arrangeCueScore(g, g.sheet, add);
    return notes;
  }
  const bar = 4 * g.beat,
    step = g.beat / 4;
  const scale = g.gpu ? [0, 3, 5, 7, 10, 12, 15] : [0, 3, 5, 7, 10, 12, 14];
  const chords = g.gpu ? [0, -5, -2, -7] : g.cpu ? [0, -2, -5, -7] : [0, -5, 3, -2];
  const root = g.gpu ? 38 : g.cpu ? 40 : 36 + (g.seed % 5);
  const motif = g.gpu ? [0, 3, 2, 5, 4, 2, 3, 1] : [0, 2, 1, 4, 3, 2, 5, 1];
  for (let b = 0; b * bar < g.duration; b++) {
    const barAt = b * bar,
      tRoot = root + chords[b % 4];
    const building = barAt >= g.duration * 0.34,
      final = barAt >= g.duration * 0.68;
    const kickPattern = b % 4 === 3 ? [0, 6, 10, 14] : g.gpu ? [0, 6, 10] : [0, 7, 10];
    for (const k of kickPattern)
      add('kick', barAt + k * step, Math.min(0.32, g.beat * 0.72), 0, k === 0 ? 0.76 : 0.57);
    for (const k of [4, 12]) {
      add('snare', barAt + k * step + 0.004, 0.19, 0, k === 12 ? 0.53 : 0.47, -0.045);
      add('clap', barAt + k * step + 0.014, 0.115, 0, k === 12 ? 0.35 : 0.3, 0.24);
    }
    for (let k = 0; k < 16; k += 2) {
      const accented = k % 4 === 2,
        open = (k === 14 && b % 2 === 1) || (final && k === 6);
      add(
        'hat',
        barAt + k * step + (accented ? 0.006 : 0),
        open ? 0.15 : 0.056,
        0,
        (accented ? 0.19 : 0.11) * (0.72 + 0.42 * g.bright),
        accented ? 0.4 : -0.29
      );
    }
    if (building) {
      add('hat', barAt + 11 * step + 0.008, 0.039, 0, 0.073, -0.47);
      if (b % 2 === 1) add('rim', barAt + 15 * step, 0.067, 76, 0.13, 0.32);
    }
    add('foundation', barAt, bar, tRoot, 0.24);
    for (let k = 1; k < 16; k += 2) {
      if (k === 3 && b % 2 === 0) continue;
      add(
        'shaker',
        barAt + k * step + 0.008,
        step * 0.98,
        0,
        (0.068 + 0.035 * g.bright) * (k % 4 === 3 ? 0.85 : 1),
        k % 4 === 1 ? 0.53 : -0.37
      );
    }
    const bass = g.gpu
      ? [
          [0, 0, 2.9],
          [3, 0, 0.86],
          [6, 7, 1.5],
          [8, 0, 2.2],
          [11, 12, 0.72],
          [14, 7, 1.45]
        ]
      : [
          [0, 0, 3.55],
          [5, 7, 1.4],
          [8, 0, 2.9],
          [12, 0, 1.35],
          [15, 3, 0.7]
        ];
    for (const [k, n, s] of bass)
      add(
        'bass',
        barAt + k * step,
        step * s,
        tRoot + (k === 15 && b % 4 === 3 ? 5 : n),
        k % 8 === 0 ? 0.5 : 0.39
      );
    // Slow chord changes and syncopated stabs make the sustained tonal layer breathe.
    const voices = b % 4 === 1 ? [0, 4, 7, 14] : [0, 3, 7, 10];
    for (const k of [0, 7, 10]) {
      for (const [j, n] of voices.entries()) {
        const pitch = tRoot + 24 + n;
        const length = step * (k === 0 ? 5.5 : k === 7 ? 1.65 : 3.2);
        add(
          'keys',
          barAt + k * step + j * 0.004,
          length,
          pitch,
          (0.131 + 0.028 * g.tonal) * (k === 0 ? 1 : 0.7),
          [-0.55, 0.36, -0.22, 0.56][j]
        );
      }
    }
    // A short call-and-response changes register and density as the lesson moves into operation.
    const steps = g.gpu ? (building ? [2, 5, 9, 11, 14] : [2, 9, 14]) : building ? [3, 6, 9, 13] : [3, 9];
    steps.forEach((k, j) => {
      const degree = motif[(b * 3 + j) % motif.length];
      add(
        'lead',
        barAt + k * step + 0.012,
        step * (j === steps.length - 1 ? 2.6 : 1.45),
        tRoot + 24 + scale[degree],
        0.19 + (final ? 0.04 : 0),
        j % 2 ? 0.23 : -0.18
      );
    });
    if (b % 4 === 3) {
      for (const [j, k] of [13.5, 14.5, 15, 15.5].entries())
        add('tom', barAt + k * step, 0.09, 55 - j * 2, 0.15 + j * 0.032, j % 2 ? 0.2 : -0.22);
    }
  }
  let time = 0;
  for (const [i, scene] of plan.scenes.entries()) {
    const next = i ? scene.presentation?.phase : 'opening';
    const change = i && next !== plan.scenes[i - 1].presentation?.phase;
    const key = i === 0 || i === plan.scenes.length - 1 || change;
    if (key) {
      if (i && time > 0.7) {
        const length = Math.min(0.5, g.beat * 0.82, plan.scenes[i - 1].duration * 0.45);
        add('riser', time - length, length, 55, 0.25, 0.38);
      }
      add('impact', time, 0.28, i % 2 ? 39 : 43, 0.38, -0.06);
      if (i && scene.duration > 0.65) add('spark', time + 0.025, 0.34, g.gpu ? 84 : 76, 0.16, 0.52);
    } else {
      // The picture's hard-cut and label cues are mixed separately from the music.
      if (scene.presentation?.reveal === 'wipe') add('spark', time + 0.018, 0.18, 73, 0.12, 0.34);
    }
    time += scene.duration;
  }
  // A few source attack positions become original musical accents outside the drum grid.
  let last = -2;
  for (const at of g.onsets) {
    if (at - last < 1.6 || at < 0.3 || Math.abs(at / g.beat - Math.round(at / g.beat)) < 0.14) continue;
    add('rim', at, 0.065, g.gpu ? 78 : 72, 0.085, 0.28);
    last = at;
  }
  return notes;
}

function voice(event, sampleRate, mid, side, bright) {
  const start = Math.round(event.at * sampleRate),
    length = Math.min(Math.ceil(event.duration * sampleRate), mid.length - start);
  let seed = event.seed | 0,
    fast = 0,
    slow = 0,
    pink = 0;
  const freq = event.pitch,
    kind = event.kind;
  const attack = kind === 'keys' ? 0.009 : kind === 'bass' ? 0.005 : kind === 'lead' ? 0.006 : 0.0015;
  const fastCoefficient = 1 - Math.exp((-tau * Math.min(6500, sampleRate * 0.38)) / sampleRate);
  const slowCoefficient = 1 - Math.exp((-tau * 1300) / sampleRate);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate,
      u = i / length,
      p = tau * freq * t;
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const white = (seed >>> 0) / 2147483648 - 1;
    fast += fastCoefficient * (white - fast);
    slow += slowCoefficient * (white - slow);
    pink += 0.06 * (white - pink);
    const air = fast - slow;
    let sample;
    switch (kind) {
      case 'foundation':
        sample =
          (Math.sin(p) + 0.29 * Math.sin(2 * p) + 0.18 * Math.sin(3.001 * p)) *
          (0.76 + 0.12 * Math.cos(tau * t * 1.8)) *
          Math.min(1, t / 0.035, (1 - u) * 33);
        break;
      case 'kick':
        sample =
          (Math.sin(tau * (48 * t + 2.1 * (1 - Math.exp(-t * 43)))) + 0.14 * Math.sin(tau * 96 * t)) *
            Math.exp(-t * 14) +
          0.14 * air * Math.exp(-t * 100);
        break;
      case 'bass': {
        const env = Math.min(1, (event.duration - t) / 0.045);
        const core =
          Math.sin(p) +
          0.34 * Math.sin(p * 2) +
          (0.2 + 0.05 * bright) * Math.sin(p * 3) +
          0.095 * Math.sin(p * 4.01);
        sample = Math.tanh(core * 1.27) * (0.69 + 0.31 * Math.exp(-t * 14)) * Math.max(0, env);
        break;
      }
      case 'snare':
        sample =
          0.69 * (fast - 0.45 * slow) * Math.exp(-t * 23) +
          0.57 * Math.sin(tau * (172 * t + 0.24 * (1 - Math.exp(-t * 89)))) * Math.exp(-t * 29);
        break;
      case 'shaker':
        sample = (air + pink * 0.35) * Math.sin(Math.PI * u) ** 0.78;
        break;
      case 'clap': {
        const burst = t < 0.032 ? 0.45 + 0.55 * Math.cos((tau * t) / 0.014) : 1;
        sample = 1.45 * air * burst * Math.exp(-t * 30);
        break;
      }
      case 'hat':
        sample =
          (air * 0.72 +
            (white - fast) * 1.65 +
            0.09 * Math.sin(tau * 4363 * t + 1.8 * Math.sin(tau * 3023 * t))) *
          Math.exp(-u * 4.7);
        break;
      case 'keys': {
        const body =
          Math.sin(p + 1.55 * Math.exp(-t * 10) * Math.sin(3 * p)) +
          0.25 * Math.sin(p * 2.002) +
          0.18 * Math.sin(p * 3.002) +
          0.12 * Math.sin(p * 5.002);
        sample = body * Math.exp(-t * 3.3) * Math.min(1, (1 - u) * 6);
        break;
      }
      case 'lead':
        sample =
          (Math.sin(p + 1.9 * Math.exp(-t * 10) * Math.sin(3 * p)) +
            0.22 * Math.sin(2.002 * p) +
            0.14 * Math.sin(4 * p) +
            0.12 * Math.sin(6.001 * p)) *
          Math.exp(-t * 5.8) *
          Math.min(1, (1 - u) * 6);
        break;
      case 'rim':
        sample = (0.7 * Math.sin(p) + 0.37 * Math.sin(p * 1.61) + 0.35 * air) * Math.exp(-t * 58);
        break;
      case 'tom':
        sample = (Math.sin(p + 0.68 * (1 - Math.exp(-23 * t))) + 0.18 * Math.sin(2 * p)) * Math.exp(-t * 25);
        break;
      case 'riser':
        sample =
          (air * (0.28 + 1.35 * u) + pink * 0.5 + Math.sin(tau * (150 * t + 650 * t * u * u)) * 0.13) * u * u;
        break;
      case 'impact':
        sample =
          (Math.sin(tau * (48 * t + 0.71 * (1 - Math.exp(-30 * t)))) * 0.75 +
            slow * 0.5 * Math.exp(-t * 10)) *
          Math.exp(-t * 13);
        break;
      case 'spark':
        sample = (Math.sin(p) + 0.44 * Math.sin(p * 1.996) + 0.19 * Math.sin(p * 3.04)) * Math.exp(-t * 14);
        break;
      default:
        continue;
    }
    const edge = Math.min(1, t / attack, (length - i) / (sampleRate * 0.009));
    const v = sample * event.gain * edge;
    mid[start + i] += v;
    if (side) side[start + i] += event.pan * v;
    if (kind === 'lead' || kind === 'keys') {
      const echo = start + i + Math.round((kind === 'lead' ? 0.133 : 0.079) * sampleRate);
      if (echo < mid.length) {
        mid[echo] += v * 0.17;
        if (side) side[echo] -= event.pan * v * 0.25;
      }
    }
  }
}
const ceiling = (v) =>
  Math.abs(v) < 0.74 ? v : Math.sign(v) * (0.74 + 0.118 * Math.tanh((Math.abs(v) - 0.74) / 0.118));

export function originalInstrumental(plan, rate, start, count, sideOut) {
  const g = groove(plan),
    size = Math.ceil(g.duration * rate);
  const mid = new Float32Array(size),
    side = sideOut ? new Float32Array(size) : null;
  for (const event of arrange(plan, g)) voice(event, rate, mid, side, g.bright);
  let power = 0,
    cursor = 0,
    action = 0;
  const key = g.sheet.cues;
  const payoff = key.find((c) => ['pixel-reveal', 'result-reveal'].includes(c.event));
  for (let i = 0; i < size; i++) {
    const t = i / rate;
    while (cursor + 1 < g.levels.length && g.levels[cursor + 1].at <= t) cursor++;
    let gain = 1;
    if (g.levels.length) {
      const a = g.levels[cursor],
        b = g.levels[cursor + 1] || a;
      const blend = clamp((t - a.at) / (b.at - a.at || 1), 0, 1);
      const above = g.levels.length > 1 ? a.db + blend * (b.db - a.db) - g.referenceDb : 0;
      gain = 10 ** (clamp(above, -44, 4) / 20);
    }
    if (key.length) {
      while (action + 1 < key.length && t - key[action].at > 0.125) action++;
      const delta = t - key[action].at;
      if (delta >= -0.045 && delta < 0.12) {
        const amount = delta < 0 ? (delta + 0.045) / 0.045 : 1 - delta / 0.12;
        gain *= 1 - 0.25 * Math.max(0, amount);
      }
      if (payoff && t >= payoff.at - 0.205 && t < payoff.at) {
        // Pull the entire band back before the reveal, including ringing tails.
        gain *= 1 - 0.9 * Math.min(1, (t - payoff.at + 0.205) / 0.035);
      }
    }
    mid[i] *= gain;
    if (side) side[i] *= gain;
    power += mid[i] * mid[i] + (side ? side[i] * side[i] : 0);
  }
  // Master over the full arrangement so a trimmed export is the same performance.
  // A gentle peak knee leaves headroom for AAC and the later narration mix.
  const targetDb = clamp(g.referenceDb, -26, -15.1);
  const master = clamp(10 ** (targetDb / 20) / Math.sqrt(power / Math.max(1, size) || 1), 0.18, 2.4);
  const output = new Float32Array(count),
    offset = Math.round(start * rate);
  for (let i = 0; i < count; i++) {
    const m = (mid[i + offset] || 0) * master,
      s = (side?.[i + offset] || 0) * master;
    const l = ceiling(m + s),
      r = ceiling(m - s);
    output[i] = (l + r) * 0.5;
    if (sideOut) sideOut[i] = (l - r) * 0.5;
  }
  return output;
}
