import { trainingTimeline } from './model-training-timeline.mjs';

const tau = 2 * Math.PI;
const freq = (note) => 440 * 2 ** ((note - 69) / 12);
const bounded = (x) => Math.min(1, Math.max(0, x));
const wave = (phase) => Math.sin(tau * phase);

// Additive oscillators keep the square/pulse and triangle voices soft at phone-speaker frequencies.
// Sample positions refer to the untrimmed transport. Slicing a draft cannot restart a phrase or LFSR hit.
function play(span, at, length, sample, pan = 0) {
  const origin = Math.round(at * span.rate),
    count = Math.round(length * span.rate);
  const lo = Math.max(0, span.first - origin),
    hi = Math.min(count, span.first + span.mid.length - origin);
  for (let i = lo; i < hi; i++) {
    const y = sample(i / span.rate),
      destination = origin + i - span.first;
    span.mid[destination] += y;
    if (span.side) span.side[destination] += pan * y;
  }
}

function voice(span, at, length, note, tone, gain, pan = 0, from = note) {
  if (length <= 0.001) return;
  const f = freq(note),
    glide = (freq(from) - f) * 0.024;
  const triangle = tone === 'triangle' || tone === 'bass';
  const duty = tone === 'lead' ? 0.37 : tone === 'echo' ? 0.26 : 0.2;
  const partials = [];
  for (let h = 1; h <= 9 && h * f < span.rate * 0.43; h++) {
    if (triangle && h % 2 === 0) continue;
    const weight = triangle
      ? (h % 4 === 3 ? -1 : 1) / (h * h)
      : (Math.sin(Math.PI * duty * h) / (h * Math.sin(Math.PI * duty))) * Math.exp(-0.15 * (h - 1));
    partials.push([h, weight]);
  }
  const release = tone === 'bass' ? 0.055 : 0.075;
  play(
    span,
    at,
    length + release,
    (t) => {
      const phase =
        f * t +
        glide * (1 - Math.exp(-t / 0.024)) +
        (tone === 'lead' ? 0.03 * wave(5.2 * t) * bounded(3 * t) : 0);
      let sum = tone === 'bass' ? 0.19 * wave(2 * phase) : 0;
      for (const [h, weight] of partials) sum += weight * wave(h * phase);
      const envelope =
        bounded(t / (tone === 'bass' ? 0.009 : 0.008)) * Math.exp((-5 * Math.max(t - length, 0)) / release);
      return gain * sum * envelope * (0.74 + 0.26 * Math.exp(-7 * t));
    },
    pan
  );
}

// Stateless integer noise keeps every cropped drum and impact identical to its full-timeline attack.
function hash(index) {
  let n = Math.imul(index ^ (index >>> 16), 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
}
function drum(span, at, kind, gain, pan, seed) {
  const length = kind === 'kick' ? 0.205 : kind === 'snare' ? 0.145 : 0.061;
  play(
    span,
    at,
    length,
    (t) => {
      const tick = Math.floor(t * (kind === 'hat' ? 10900 : 8600));
      const noise = hash(tick + seed),
        previous = hash(tick + seed - 1);
      if (kind === 'kick')
        return gain * bounded(t / 0.002) * Math.exp(-17 * t) * wave(48 * t + 1.48 * (1 - Math.exp(-31 * t)));
      const grit =
        kind === 'snare'
          ? 0.61 * noise + 0.3 * previous + 0.24 * wave(159 * t) * Math.exp(-22 * t)
          : 0.43 * (noise - 0.65 * previous);
      return gain * bounded(t / 0.002) * grit * Math.exp(-t * (kind === 'snare' ? 26 : 75));
    },
    pan
  );
}

// B♭–C–G–E♭ returns in changing registers. The C is short and the G is held across the beat.
const homePhrase = [
  [0, 70, 0.63],
  [0.76, 72, 0.42],
  [1.29, 67, 1.11],
  [2.64, 75, 1.05]
];
const answerPhrase = [
  [0.19, 63, 0.57],
  [0.95, 65, 0.63],
  [1.75, 67, 0.8],
  [3.02, 70, 0.55]
];
function phrase(span, at, beat, notes, gain, transpose = 0) {
  let previous;
  for (const [offset, pitch, held] of notes) {
    const key = pitch + transpose,
      origin = at + offset * beat;
    voice(
      span,
      origin,
      held * beat,
      key,
      'lead',
      gain,
      -0.11,
      previous === undefined ? key : key + Math.sign(previous - key) * 1.55
    );
    voice(span, origin + 0.112, held * beat * 0.86, key, 'echo', gain * 0.13, 0.78);
    previous = key;
  }
}

const chapters = [
  // Root and two inner voices move independently under the repeated arcade melody.
  ['launch', 4, 39, [55, 58]],
  ['example', 4, 36, [51, 55]],
  ['model', 4, 32, [51, 55]],
  ['compare', 4, 34, [53, 56]],
  ['adjust', 6, 29, [48, 56]],
  ['retry', 4, 34, [50, 56]]
];
function blocks(span, start, end, beats, root, chord, chapter) {
  const beat = (end - start) / beats,
    total = end - start;
  voice(span, start + 0.028, total * 0.82, root + 24, 'triangle', chapter === 0 ? 0.061 : 0.11, -0.18);
  for (const [i, note] of chord.entries()) {
    voice(span, start + 0.012 * i, total * 0.81, note, 'triangle', 0.073, i ? 0.33 : -0.3);
    if (chapter > 1)
      voice(span, start + beat * (beats - 1.5), beat * 0.73, note + 12, 'echo', 0.036, i ? -0.26 : 0.27);
  }
  for (let b = 0; b < beats; b++) {
    const origin = start + b * beat;
    if (b === 0 || b === 2 || b === 4) {
      voice(span, origin, beat * (b === 0 ? 1.4 : 0.75), root + (b === 4 ? 7 : 0), 'bass', 0.21);
      drum(span, origin, 'kick', 0.245, 0, 211 + chapter * 31 + b);
    } else if (chapter > 0) drum(span, origin, 'snare', 0.18, -0.15, 521 + chapter * 31 + b);
    if (chapter > 0 && b % 2)
      voice(span, origin + 0.65 * beat, 0.31 * beat, root + (b === beats - 1 ? 12 : 7), 'bass', 0.15);
    if (chapter > 1) drum(span, origin + 0.54 * beat, 'hat', 0.118, 0.33, 731 + chapter * 31 + b);
    if (chapter > 3 && b % 2) drum(span, origin + 0.8 * beat, 'hat', 0.073, -0.4, 901 + chapter * 31 + b);
  }
  return beat;
}

function shade(span, start, end, depth, gateStart = false) {
  const lo = Math.max(0, Math.floor(start * span.rate) - span.first),
    hi = Math.min(span.mid.length, Math.ceil(end * span.rate) - span.first);
  for (let i = lo; i < hi; i++) {
    const t = (i + span.first) / span.rate;
    const v = gateStart ? depth + (1 - depth) * bounded((end - t) / (end - start)) : depth;
    span.mid[i] *= v;
    if (span.side) span.side[i] *= v;
  }
}
export function renderTrainingScore(plan, rate, start, frames, side) {
  const timeline = trainingTimeline(plan),
    span = { rate, first: Math.round(start * rate), mid: new Float32Array(frames), side };
  const first = (name) => timeline.cues.find((cue) => cue.event === name).at;
  const iterations = timeline.cues.filter((cue) => cue.event === 'iterate-predict');
  const launch = first('launch');
  voice(span, launch * 0.13, launch * 0.64, 58, 'triangle', 0.14, 0.1, 53);
  for (const [c, [event, beats, root, chord]] of chapters.entries()) {
    const at = first(event),
      end = c === chapters.length - 1 ? iterations[0].at : first(chapters[c + 1][0]);
    const beat = blocks(span, at, end, beats, root, chord, c);
    if (c === 0) {
      // A confident half-phrase lands on the floor with the missed ball.
      const shortBeat = (first('miss') - at) / 2;
      phrase(
        span,
        at,
        shortBeat,
        [
          [0, 70, 0.56],
          [0.76, 72, 0.42],
          [1.29, 67, 0.56]
        ],
        0.157
      );
    } else if (c === 1 || c === 5) phrase(span, at, beat, homePhrase, 0.154);
    else if (c === 2 || c === 4) {
      phrase(span, at, beat, answerPhrase, 0.14);
      if (c === 4) {
        // A triangle countermelody answers the rising update sound in the other register.
        for (const [p, n, length] of [
          [0.5, 51, 0.9],
          [2, 55, 0.75],
          [3.5, 58, 0.75],
          [4.75, 60, 0.65]
        ])
          voice(span, at + p * beat, length * beat, n, 'triangle', 0.108, 0.25);
      }
    } else
      phrase(
        span,
        at,
        beat,
        [
          [0.35, 65, 0.63],
          [1.5, 68, 0.73],
          [2.65, 67, 0.76]
        ],
        0.107
      );
  }
  const roots = [36, 32, 29, 34],
    counter = [63, 65, 67, 70],
    melody = [70, 72, 67, 75, 72, 70, 67, 68, 70, 72, 75, 77, 74];
  const updates = timeline.cues.filter((cue) => cue.event === 'iterate-update');
  for (const [i, cue] of iterations.entries()) {
    const t = cue.at,
      end = iterations[i + 1]?.at ?? first('test'),
      beat = end - t;
    const root = roots[Math.min(3, Math.floor(i / 3))],
      up = updates[i].at;
    // Each pass occupies one beat. We alternate registers and drum parts as the passes tighten.
    voice(span, t, beat * (i % 3 === 0 ? 0.82 : 0.49), root + (i % 3 === 2 ? 7 : 0), 'bass', 0.228);
    if (i > 3) voice(span, up, Math.max(0.025, end - up) * 0.76, root + (i % 2 ? 12 : 7), 'bass', 0.154);
    if (!(i % 2)) drum(span, t, 'kick', 0.255, 0, 1921 + i);
    else drum(span, t, 'snare', 0.194, -0.17, 1941 + i);
    drum(span, up, 'hat', 0.126, i % 2 ? 0.35 : -0.29, 1981 + i);
    if (i <= 6 || !(i % 2))
      voice(span, t, beat * (i % 4 === 2 ? 0.91 : 0.57), melody[i], 'lead', 0.157, -0.1, melody[i] - 0.9);
    if (i % 2) voice(span, t + 0.29 * beat, 0.62 * beat, counter[i % 4], 'triangle', 0.133, 0.27);
    // The lower answer turns into a climbing octave in the last four passes.
    voice(span, t + 0.015, 0.82 * beat, root + (i > 8 ? 24 : 19), 'triangle', 0.095 + 0.004 * i, -0.17);
    if (i % 3 === 0) {
      const next = iterations[Math.min(i + 3, iterations.length - 1)]?.at ?? end;
      voice(span, t, Math.max(beat, next - t) * 0.88, root + 24, 'triangle', 0.074, -0.24);
    }
  }
  const test = first('test'),
    rest = first('rest'),
    catchAt = first('catch'),
    win = first('win'),
    loop = first('loop');
  const phraseBeat = (rest - test) / 2.25;
  voice(span, test, rest - test, 34, 'bass', 0.192);
  voice(span, test, rest - test - 0.055, 53, 'triangle', 0.085, 0.21);
  phrase(
    span,
    test,
    phraseBeat,
    [
      [0, 70, 0.56],
      [0.75, 72, 0.51],
      [1.45, 74, 0.7]
    ],
    0.17
  );
  const finalBeat = (loop - catchAt) / 4;
  voice(span, catchAt, loop - catchAt, 39, 'bass', 0.232);
  for (const [i, n] of [51, 55, 58, 62].entries())
    voice(span, catchAt + 0.014 * i, loop - catchAt - 0.08, n, 'triangle', 0.065, (i - 1.5) * 0.22);
  phrase(
    span,
    catchAt,
    finalBeat,
    [
      [0, 75, 1.65],
      [1.85, 79, 0.63],
      [2.65, 82, 0.65],
      [3.35, 79, 0.54]
    ],
    0.165
  );
  drum(span, catchAt, 'kick', 0.268, 0, 2581);
  drum(span, win, 'snare', 0.15, -0.12, 2582);
  const tail = timeline.duration - loop;
  voice(span, loop, tail * 0.88, 39, 'bass', 0.195);
  phrase(span, loop, tail, [[0, 75, 0.75]], 0.111);
  // Tighter iterations add an audible crescendo before the band thins for the unseen launch.
  const practiceStart = iterations[0].at;
  const firstPractice = Math.max(0, Math.ceil(practiceStart * rate) - span.first);
  const practiceEnd = Math.min(frames, Math.ceil(test * rate) - span.first);
  for (let i = firstPractice; i < practiceEnd; i++) {
    const t = (span.first + i) / rate;
    const lift = 1 + 0.2 * bounded((t - practiceStart) / (test - practiceStart)) * bounded((test - t) / 0.035);
    span.mid[i] *= lift;
    if (side) side[i] *= lift;
  }
  const miss = first('miss');
  shade(span, miss - 0.09, miss, 0.16, true);
  shade(span, miss, miss + 0.2, 0.22);
  // A true digital rest between aim and catch, including earlier release and echo tails.
  shade(span, rest - 0.045, rest, 0, true);
  shade(span, rest, catchAt, 0);
  return span.mid;
}

const sounds = {
  launch: ['throw', 0.27, 0.25],
  predict: ['prediction', 0.245, 0.2],
  miss: ['miss', 0.5, 0.34],
  example: ['card', 0.12, 0.2],
  label: ['label', 0.27, 0.2],
  model: ['open', 0.32, 0.16],
  compare: ['compare', 0.29, 0.2],
  gap: ['gap', 0.31, 0.19],
  adjust: ['adjust', 0.33, 0.21],
  bias: ['bias', 0.17, 0.14],
  gain: ['gain', 0.19, 0.14],
  retry: ['throw', 0.25, 0.22],
  closer: ['closer', 0.31, 0.2],
  'iterate-predict': ['prediction', 0.105, 0.077],
  'iterate-compare': ['compare', 0.1, 0.069],
  'iterate-update': ['adjust', 0.106, 0.086],
  test: ['hold', 0.27, 0.19],
  aim: ['prediction', 0.24, 0.17],
  catch: ['catch', 0.42, 0.3],
  win: ['win', 0.37, 0.17],
  loop: ['card', 0.12, 0.11]
};
export function trainingFoley(plan, mode) {
  const { duration, cues } = trainingTimeline(plan),
    r = cues.find((c) => c.event === 'rest').at;
  return cues.flatMap((c) => {
    const recipe = sounds[c.event];
    if (!recipe) return [];
    const [kind, len, level] = recipe,
      fast = c.event.startsWith('iterate-');
    // As the loop speeds up, pass the foreground between the three steps rather than tripling its level.
    const spotlight =
      fast && c.index >= 4 ? (['prediction', 'compare', 'adjust'][c.index % 3] === kind ? 1 : 0.43) : 1;
    return [
      {
        training: true,
        ...c,
        kind,
        fast,
        length: Math.min(len, duration - c.at, c.at < r ? r - c.at : Infinity),
        gain: level * spotlight * (mode === 'narration' ? 0.49 : 1)
      }
    ];
  });
}

export function mixTrainingFoley(mid, cue, rate, first) {
  const span = { mid, rate, first },
    len = cue.length,
    k = cue.kind,
    fast = cue.fast;
  const two = (t, offset, frequency, decay) =>
    t >= offset ? Math.exp(-(t - offset) * decay) * wave((t - offset) * frequency) : 0;
  const vary = (cue.index ?? 0) % 4;
  play(span, cue.at, len, (t) => {
    const x = t / len,
      n = hash(Math.floor(t * 9000) + cue.frame * 167),
      env = bounded(t / 0.0025) * bounded((len - t) / 0.012);
    let value = 0;
    if (k === 'throw') value = (0.56 * wave(245 * t + 390 * t * t) + 0.17 * n) * Math.sin(Math.PI * x) ** 0.8;
    else if (k === 'miss') {
      const fall = 174 * t + 1.85 * (1 - Math.exp(-25 * t));
      value =
        0.84 * wave(fall) * Math.exp(-11 * t) +
        0.45 * wave(251 * t - 72 * t * t) * Math.exp(-6 * t) +
        0.44 * n * Math.exp(-55 * t);
    } else if (k === 'prediction') {
      value = 0.67 * two(t, 0, freq(70), fast ? 42 : 20) + 0.69 * two(t, len * 0.4, freq(75), fast ? 43 : 22);
    } else if (k === 'compare' || k === 'gap') {
      const base = k === 'compare' ? freq(67) : freq(63),
        other = base * 2 ** ((fast && vary > 1 ? 1 : 2) / 12);
      value = 0.64 * two(t, 0, other, fast ? 47 : 18) + 0.71 * two(t, len * 0.42, base, fast ? 45 : 18);
    } else if (k === 'adjust' || k === 'bias' || k === 'gain') {
      const base = k === 'bias' ? 55 : k === 'gain' ? 62 : 60;
      value =
        0.64 * two(t, 0, freq(base), fast ? 52 : 30) +
        0.68 * two(t, len * 0.25, freq(base + 4), fast ? 53 : 29) +
        0.67 * two(t, len * 0.53, freq(base + 7), fast ? 48 : 26);
    } else if (k === 'card') value = (0.74 * wave(233 * t) + 0.47 * n) * Math.exp(-47 * t);
    else if (k === 'catch') {
      // Soft glove/paddle contact under a bell-like, consonant E♭ fifth. Everything before it is silent.
      value =
        0.75 * wave(90 * t + 0.91 * (1 - Math.exp(-32 * t))) * Math.exp(-17 * t) +
        0.41 * n * Math.exp(-78 * t) +
        0.52 * two(t, 0.018, freq(75), 11) +
        0.32 * two(t, 0.04, freq(82), 12);
    } else {
      const notes =
        k === 'label'
          ? [67, 74]
          : k === 'open'
            ? [55, 62]
            : k === 'closer'
              ? [65, 67]
              : k === 'hold'
                ? [70, 74]
                : [75, 82];
      value = 0.68 * two(t, 0, freq(notes[0]), 20) + 0.64 * two(t, len * 0.37, freq(notes[1]), 18);
    }
    return cue.gain * value * env;
  });
}
