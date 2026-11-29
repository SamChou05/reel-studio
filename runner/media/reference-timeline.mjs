import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const round = (n) => Math.round(n * 1000) / 1000;
export function timelineTimes(duration) {
  if (!(Number.isFinite(duration) && duration > 0)) return [];
  const end = Math.max(0, duration - Math.min(0.12, duration / 5));
  const count = Math.min(180, Math.max(2, Math.ceil(end * 2) + 1));
  return Array.from({ length: count }, (_, i) => round((end * i) / (count - 1)));
}

function measure(data, previous) {
  let luma = 0,
    edges = 0,
    shift = 0,
    overlay = 0,
    overlayPixels = 0;
  const rgb = [0, 0, 0];
  const gray = (p) => (data[p] * 0.2126 + data[p + 1] * 0.7152 + data[p + 2] * 0.0722) / 255;
  for (let i = 0; i < 24 * 32; i++) {
    const p = i * 4,
      y = Math.floor(i / 24),
      value = gray(p);
    luma += value;
    if (i % 24) edges += Math.abs(value - gray(p - 4));
    let diff = 0;
    for (let c = 0; c < 3; c++) {
      rgb[c] += data[p + c];
      if (previous) diff += Math.abs(data[p + c] - previous[p + c]) / (3 * 255);
    }
    shift += diff;
    if (y < 8 || y >= 24) {
      overlay += diff;
      overlayPixels++;
    }
  }
  const size = 24 * 32;
  return {
    meanLuma: round(luma / size),
    meanColor:
      '#' +
      rgb
        .map((c) =>
          Math.round(c / size)
            .toString(16)
            .padStart(2, '0')
        )
        .join(''),
    edge: round(edges / (23 * 32)),
    change: round(shift / size),
    overlayChange: round(overlay / overlayPixels)
  };
}

function representatives(samples) {
  const last = samples.length - 1,
    chosen = new Set([0, last]);
  const scored = samples.map((s, i) => ({
    index: i,
    score: s.change * 0.68 + s.overlayChange * 0.24 + (i ? Math.abs(s.edge - samples[i - 1].edge) : 0) * 0.15
  }));
  const scores = scored
    .slice(1)
    .map((s) => s.score)
    .sort((a, b) => a - b);
  const median = scores[Math.floor(scores.length / 2)] || 0;
  const spread = scores.map((s) => Math.abs(s - median)).sort((a, b) => a - b);
  const threshold = Math.max(0.065, median + 2.75 * (spread[Math.floor(spread.length / 2)] || 0));
  const ranked = scored.slice(1).sort((a, b) => b.score - a.score);
  const changes = [];
  for (const { index, score } of ranked) {
    if (score < threshold) break;
    if (changes.every((j) => Math.abs(samples[index].at - samples[j].at) > 0.8)) changes.push(index);
  }
  // Always cover the full timeline, then retain both sides of the strongest visual changes.
  const limit = Math.min(18, samples.length);
  for (let i = 1; i < Math.min(8, limit) - 1; i++)
    chosen.add(Math.round((i * last) / (Math.min(8, limit) - 1)));
  for (const i of changes) {
    if (chosen.size >= limit) break;
    chosen.add(i);
    if (chosen.size < limit) chosen.add(i - 1);
  }
  // Fill remaining places by prioritizing large unsampled spans and motion within them.
  while (chosen.size < limit) {
    let best = -1,
      value = -1;
    for (const { index, score } of scored)
      if (!chosen.has(index)) {
        const gap = Math.min(...Array.from(chosen, (j) => Math.abs(index - j)));
        const candidate = gap * (1 + Math.min(1, score * 4));
        if (candidate > value) {
          value = candidate;
          best = index;
        }
      }
    chosen.add(best);
  }
  return {
    indices: [...chosen].sort((a, b) => a - b),
    boundaries: changes.sort((a, b) => a - b).map((i) => samples[i].at)
  };
}

async function makeBoard(paths, samples, indices, folder, n) {
  const width = 340,
    height = 496,
    label = 30,
    cols = Math.min(3, indices.length),
    rows = Math.ceil(indices.length / cols);
  const canvas = createCanvas(width * cols, (height + label) * rows),
    ctx = canvas.getContext('2d');
  ctx.fillStyle = '#161616';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'white';
  ctx.font = '18px sans-serif';
  for (const [j, i] of indices.entries()) {
    const image = await loadImage(paths[i]),
      s = Math.min(width / image.width, height / image.height);
    const w = Math.round(image.width * s),
      h = Math.round(image.height * s);
    const x = (j % cols) * width,
      y = Math.floor(j / cols) * (height + label);
    ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h);
    ctx.fillText(samples[i].at.toFixed(2) + ' s', x + 7, y + height + 21);
  }
  const dest = path.join(folder, 'timeline-' + (n + 1) + '.jpg');
  await writeFile(dest, await canvas.encode('jpeg', 88), { mode: 0o600 });
  return dest;
}

export async function compileTimeline(paths, times, duration, folder) {
  if (paths.length !== times.length || paths.length < 2)
    throw Error('Two or more timestamped source frames are required.');
  const tiny = createCanvas(24, 32),
    ctx = tiny.getContext('2d'),
    samples = [];
  let previous = null;
  for (const [index, frame] of paths.entries()) {
    ctx.drawImage(await loadImage(frame), 0, 0, 24, 32);
    const data = ctx.getImageData(0, 0, 24, 32).data;
    samples.push({ at: times[index], ...measure(data, previous) });
    previous = data;
  }
  const { indices, boundaries } = representatives(samples),
    frames = [];
  for (let i = 0; i < indices.length; i += 6)
    frames.push(await makeBoard(paths, samples, indices.slice(i, i + 6), folder, frames.length));
  return {
    duration,
    frames,
    sampledFrameCount: samples.length,
    timeline: {
      duration: round(duration),
      sampleCount: samples.length,
      intervalSeconds: round((times.at(-1) - times[0]) / (times.length - 1)),
      coverageStart: times[0],
      coverageEnd: times.at(-1),
      keyframes: indices.map((i) => samples[i]),
      boundaries,
      samples
    }
  };
}
