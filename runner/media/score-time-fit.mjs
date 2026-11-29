import { trainingScoreAnchors } from './training-score-marks.mjs';

// Waveform-similarity overlap-add. Both stereo channels use one phase offset.
// Pin the first and last grains in every span so an attack and its pickup meet
// the corresponding picture contact even when neighboring spans change tempo.
function stretchSpan(input, output, src, srcEnd, dst, dstEnd, rate) {
  const sourceLength = srcEnd - src, targetLength = dstEnd - dst;
  if (targetLength <= 0 || sourceLength <= 0) return;
  if (sourceLength === targetLength) {
    output.set(input.subarray(2 * src, 2 * srcEnd), 2 * dst);
    return;
  }
  const window = Math.min(Math.round(0.036 * rate), Math.floor(sourceLength / 2), Math.floor(targetLength / 2));
  if (window < 32) {
    // Submillisecond spans can occur when two contacts share a frame in a very short cut.
    for (let i = 0; i < targetLength; i++) {
      const k = src + Math.min(sourceLength - 1, Math.floor(i * sourceLength / targetLength));
      output[2 * (dst + i)] = input[2 * k];
      output[2 * (dst + i) + 1] = input[2 * k + 1];
    }
    return;
  }
  output.set(input.subarray(2 * src, 2 * (src + window)), 2 * dst);
  const hops = Math.ceil((targetLength - window) / (window / 2));
  const stride = Math.max(1, Math.round(rate / 8000)), search = Math.round(0.004 * rate);
  let previous = dst;
  for (let i = 1; i <= hops; i++) {
    const at = dst + Math.round(i / hops * (targetLength - window));
    const overlap = previous + window - at;
    const expected = src + Math.round(i / hops * (sourceLength - window));
    let chosen = expected;
    if (i < hops) {
      const lo = Math.max(src, expected - search), hi = Math.min(srcEnd - window, expected + search);
      let best = -Infinity;
      const tryGrain = (candidate) => {
        let product = 0, energy = 0;
        for (let j = 0; j < overlap; j += stride) {
          const a = 2 * (at + j), b = 2 * (candidate + j);
          product += output[a] * input[b] + output[a + 1] * input[b + 1];
          energy += input[b] ** 2 + input[b + 1] ** 2;
        }
        const affinity = product / Math.sqrt(energy + 1);
        if (affinity > best) { best = affinity; chosen = candidate; }
      };
      tryGrain(expected);
      for (let candidate = lo; candidate <= hi; candidate += stride) tryGrain(candidate);
      const coarse = chosen;
      for (let candidate = Math.max(lo, coarse - stride + 1); candidate <= Math.min(hi, coarse + stride - 1); candidate++) tryGrain(candidate);
    }
    for (let j = 0; j < overlap; j++) {
      const w = (j + 1) / (overlap + 1), a = 2 * (at + j), b = 2 * (chosen + j);
      output[a] = Math.round(output[a] * (1 - w) + input[b] * w);
      output[a + 1] = Math.round(output[a + 1] * (1 - w) + input[b + 1] * w);
    }
    output.set(input.subarray(2 * (chosen + overlap), 2 * (chosen + window)), 2 * (at + overlap));
    previous = at;
  }
}

export function fitTrainingPerformance(bytes, plan, rate) {
  const anchors = trainingScoreAnchors(plan);
  const firstFrame = (frame) => Math.round(frame * rate / 24);
  const samples = Math.floor(bytes.length / 4);
  const positions = anchors.map(({ source, target }, i) => ({
    source: i === anchors.length - 1 ? samples : Math.min(samples, firstFrame(source)),
    target: firstFrame(target),
  }));
  if (positions.every((p) => p.source === p.target)) return bytes;
  const input = new Int16Array(bytes.buffer, bytes.byteOffset, samples * 2);
  const output = new Int16Array(positions.at(-1).target * 2);
  for (let i = 1; i < positions.length; i++) {
    const left = positions[i - 1], right = positions[i];
    stretchSpan(input, output, left.source, right.source, left.target, right.target, rate);
  }
  return Buffer.from(output.buffer);
}
