// Descriptors of the decoded 16 kHz mix. They do not identify a key, instrument or genre.
const RATE = 16000;
const WINDOW = 1024;
const HOP = 256;
const STEP = HOP / RATE;
const BANDS = 24;
const rounded = (value, digits = 2) => Number(value.toFixed(digits));
const quantile = (sorted, q) => sorted[Math.round((sorted.length - 1) * q)];
const decibels = (energy) => 10 * Math.log10(Math.max(energy, 1e-9));
const sorted = (values) => [...values].sort((a, b) => a - b);

function spectrumReader() {
  const real = new Float64Array(WINDOW),
    imag = new Float64Array(WINDOW);
  const reverse = new Uint16Array(WINDOW),
    hann = new Float64Array(WINDOW);
  const cos = new Float64Array(WINDOW / 2),
    sin = new Float64Array(WINDOW / 2);
  const bands = new Uint8Array(WINDOW / 2);
  for (let i = 0; i < WINDOW; i++) {
    reverse[i] = (reverse[i >>> 1] >>> 1) | ((i & 1) * (WINDOW / 2));
    hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1));
    if (i < WINDOW / 2) {
      cos[i] = Math.cos((2 * Math.PI * i) / WINDOW);
      sin[i] = -Math.sin((2 * Math.PI * i) / WINDOW);
      bands[i] = Math.min(
        BANDS - 1,
        Math.max(
          0,
          Math.floor((BANDS * Math.log(Math.max(1, (i * RATE) / WINDOW / 60))) / Math.log(7900 / 60))
        )
      );
    }
  }
  const powers = new Float64Array(WINDOW / 2),
    bandEnergy = new Float64Array(BANDS),
    prior = new Float64Array(BANDS);
  return (pcm, offset) => {
    let energy = 0;
    for (let i = 0; i < WINDOW; i++) {
      const value = pcm.readInt16LE(2 * (offset + i)) / 32768;
      energy += value * value;
      real[reverse[i]] = value * hann[i];
      imag[reverse[i]] = 0;
    }
    for (let size = 2; size <= WINDOW; size *= 2) {
      const half = size / 2,
        stride = WINDOW / size;
      for (let group = 0; group < WINDOW; group += size) {
        for (let j = 0; j < half; j++) {
          const a = group + j,
            b = a + half,
            k = j * stride;
          const r = real[b] * cos[k] - imag[b] * sin[k],
            q = real[b] * sin[k] + imag[b] * cos[k];
          real[b] = real[a] - r;
          imag[b] = imag[a] - q;
          real[a] += r;
          imag[a] += q;
        }
      }
    }
    bandEnergy.fill(0);
    let weight = 0,
      moment = 0,
      logPower = 0;
    for (let k = 3; k < WINDOW / 2; k++) {
      const power = real[k] * real[k] + imag[k] * imag[k];
      powers[k] = power;
      weight += power;
      moment += (power * k * RATE) / WINDOW;
      logPower += Math.log(Math.max(1e-12, power));
      bandEnergy[bands[k]] += power;
    }
    let peakPower = 0;
    for (let k = 4; k < WINDOW / 2 - 2; k++) {
      if (powers[k] >= powers[k - 1] && powers[k] > powers[k + 1]) {
        peakPower = Math.max(peakPower, powers[k - 1] + powers[k] + powers[k + 1]);
      }
    }
    let flux = 0;
    for (let i = 0; i < BANDS; i++) {
      const level = Math.log1p(Math.sqrt(bandEnergy[i]));
      flux += Math.max(0, level - prior[i]);
      prior[i] = level;
    }
    const bins = WINDOW / 2 - 3;
    const flatness = Math.exp(logPower / bins) / (weight / bins || 1);
    return {
      energy: energy / WINDOW,
      brightness: moment / (weight || 1),
      flatness,
      tonal: flatness < 0.08 && peakPower / (weight || 1) > 0.32,
      flux: flux / BANDS
    };
  };
}

function autocorrelation(values, from, to, lag) {
  let mean = 0;
  for (let i = from; i < to; i++) mean += values[i];
  mean /= Math.max(1, to - from);
  let cross = 0,
    x = 0,
    y = 0;
  for (let i = from + lag; i < to; i++) {
    const a = values[i] - mean,
      b = values[i - lag] - mean;
    cross += a * b;
    x += a * a;
    y += b * b;
  }
  return cross / (Math.sqrt(x * y) || 1);
}
function pulseProfile(flux) {
  const indefinite = { pulseConfidence: 0, rhythmRegularity: 'indeterminate' };
  const n = flux.length;
  if (n * STEP < 8) return indefinite;
  const envelope = flux.map((value, i) =>
    Math.max(0, (value + 2 * (flux[i - 1] || 0) + (flux[i - 2] || 0)) / 4)
  );
  const levels = sorted(envelope.slice(4)),
    median = quantile(levels, 0.5);
  const cutoff = Math.max(
    0.012,
    quantile(levels, 0.7),
    median + 1.7 * quantile(sorted(levels.map((x) => Math.abs(x - median))), 0.5)
  );
  const accents = [];
  for (let i = 4; i < n - 3; i++) {
    if (envelope[i] < cutoff || envelope[i] < envelope[i - 1] || envelope[i] <= envelope[i + 1]) continue;
    const peak = { at: i * STEP, weight: Math.sqrt(envelope[i] / cutoff) };
    if (accents.length && peak.at - accents.at(-1).at < 0.095) {
      if (peak.weight > accents.at(-1).weight) accents[accents.length - 1] = peak;
    } else accents.push(peak);
  }
  if (accents.length < 8) return indefinite;
  const minLag = Math.floor(60 / 184 / STEP),
    maxLag = Math.ceil(60 / 55 / STEP),
    half = Math.floor(n / 2);
  const ac = [],
    first = [],
    last = [];
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    ac[lag] = autocorrelation(envelope, 0, n, lag);
    first[lag] = autocorrelation(envelope, 0, half, lag);
    last[lag] = autocorrelation(envelope, half, n, lag);
  }
  const candidates = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (
      ac[lag] < 0.38 ||
      ac[lag] < ac[lag - 1] ||
      ac[lag] <= ac[lag + 1] ||
      Math.min(first[lag], last[lag]) < 0.26
    )
      continue;
    let best = null;
    // Check nearby grids at finer resolution than the analysis hop. Equal-phase accents
    // may occur between beats, so measure phase concentration and occupied beat slots separately.
    for (let trial = -9; trial <= 9; trial++) {
      const period = (lag + trial / 10) * STEP;
      if (60 / period < 55 || 60 / period > 184) continue;
      const phaseBins = new Float64Array(32);
      let total = 0;
      for (const a of accents) {
        const phase = Math.floor(((a.at / period) % 1) * 32);
        phaseBins[phase] += a.weight;
        total += a.weight;
      }
      const radius = Math.max(1, Math.min(3, Math.floor((0.045 * 32) / period)));
      let bestPhase = 0,
        bestWeight = 0;
      for (let j = 0; j < 32; j++) {
        let weight = 0;
        for (let d = -radius; d <= radius; d++) weight += phaseBins[(j + d + 32) % 32];
        if (weight > bestWeight) {
          bestPhase = (j + 0.5) / 32;
          bestWeight = weight;
        }
      }
      const hits = new Set();
      for (const a of accents) {
        const beat = a.at / period - bestPhase;
        if (Math.abs(beat - Math.round(beat)) < Math.min(0.12, 0.06 / period)) hits.add(Math.round(beat));
      }
      const share = bestWeight / total,
        coverage = Math.min(1, hits.size / ((n * STEP) / period));
      const score = 0.45 * ac[lag] + 0.35 * share + 0.2 * coverage;
      if (!best || score > best.score) best = { score, share, coverage, period };
    }
    if (best && best.share >= 0.5 && best.coverage >= 0.6 && Math.min(first[lag], last[lag]) >= 0.38)
      candidates.push(best);
  }
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  if (top && top.score >= 0.72) {
    const ambiguous = candidates.some(
      (c) => c !== top && c.score >= top.score - 0.065 && Math.abs(c.period / top.period - 1) > 0.08
    );
    if (!ambiguous)
      return {
        tempoBpm: Math.round(60 / top.period),
        pulseConfidence: rounded(top.score),
        rhythmRegularity: 'regular'
      };
  }
  const strongest = (array) => {
    let pick = minLag;
    for (let k = minLag + 1; k <= maxLag; k++) if (array[k] > array[pick]) pick = k;
    return pick;
  };
  const a = strongest(first),
    b = strongest(last),
    ratio = Math.max(a, b) / Math.min(a, b);
  const variable =
    n * STEP >= 16 && first[a] > 0.58 && last[b] > 0.58 && ratio > 1.12 && Math.abs(ratio - 2) > 0.12;
  return {
    pulseConfidence: top ? Math.min(0.71, rounded(top.score)) : 0,
    rhythmRegularity: variable ? 'variable' : 'indeterminate'
  };
}

export function measureMusicProfile(pcm) {
  if (!Buffer.isBuffer(pcm) || pcm.length < 2 * RATE) return null;
  const analyze = spectrumReader(),
    frames = [];
  for (let i = 0; i + WINDOW <= pcm.length / 2; i += HOP) frames.push(analyze(pcm, i));
  const levels = sorted(frames.map((frame) => decibels(frame.energy)));
  if (!levels.length || quantile(levels, 0.95) < -60) return null;
  const gate = Math.max(-62, quantile(levels, 0.95) - 45);
  const active = frames.filter((frame) => decibels(frame.energy) > gate);
  if (!active.length) return null;
  const shortLevels = [],
    window = Math.round(0.4 / STEP);
  for (let i = 0; i < frames.length; i += window) {
    const end = Math.min(frames.length, i + window);
    let total = 0;
    for (let j = i; j < end; j++) total += frames[j].energy;
    const level = decibels(total / (end - i));
    if (level > gate) shortLevels.push(level);
  }
  const rms = sorted(shortLevels);
  const levelCurve = [],
    width = Math.ceil(frames.length / 32);
  for (let i = 0; i < frames.length; i += width) {
    const end = Math.min(frames.length, i + width);
    let total = 0;
    for (let j = i; j < end; j++) total += frames[j].energy;
    levelCurve.push({
      at: rounded(((i + end - 1) * STEP) / 2),
      levelDb: rounded(decibels(total / (end - i)), 1)
    });
  }
  return {
    ...pulseProfile(frames.map((frame) => frame.flux)),
    dynamicRangeDb: rms.length ? rounded(quantile(rms, 0.9) - quantile(rms, 0.1), 1) : 0,
    brightnessHz: Math.round(quantile(sorted(active.map((f) => f.brightness)), 0.5)),
    toneShare: rounded(active.filter((f) => f.tonal).length / active.length),
    spectralFlatness: rounded(quantile(sorted(active.map((f) => f.flatness)), 0.5), 3),
    levelCurve
  };
}

export function describeMusicProfile(profile) {
  if (!profile) return '';
  const rhythm = profile.tempoBpm
    ? 'A recurring pulse measures about ' + profile.tempoBpm + ' BPM. '
    : profile.rhythmRegularity === 'variable'
      ? 'The pulse changes between sections. '
      : 'The tempo estimate is uncertain. ';
  const dynamics = profile.dynamicRangeDb;
  const levels =
    dynamics < 4 ? 'fairly even levels' : dynamics >= 10 ? 'large level changes' : 'moderate level changes';
  const texture =
    profile.toneShare >= 0.6
      ? 'concentrated tonal peaks'
      : profile.spectralFlatness >= 0.28
        ? 'a broad, noise-like spectrum'
        : 'a mix of concentrated and spread-out frequencies';
  const center =
    profile.brightnessHz < 1000
      ? Math.round(profile.brightnessHz / 10) * 10 + ' Hz'
      : (profile.brightnessHz / 1000).toFixed(1) + ' kHz';
  return (
    rhythm +
    'The mix has ' +
    levels +
    ' (' +
    dynamics +
    ' dB between quieter and louder windows), ' +
    texture +
    (profile.brightnessHz < 400
      ? ', and a low energy-weighted spectral center near '
      : ', and an energy-weighted spectral center near ') +
    center +
    '.'
  );
}
