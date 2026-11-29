import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { command, ffmpeg } from './process.mjs';
import { soundtrackFor } from './training-soundtracks.mjs';
import { fitTrainingPerformance } from './score-time-fit.mjs';
import { scoredDuration } from './training-score-marks.mjs';

function waveDuration(bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Invalid music asset.');
  let byteRate = 0;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const kind = bytes.toString('ascii', offset, offset + 4), size = bytes.readUInt32LE(offset + 4);
    if (offset + 8 + size > bytes.length) break;
    if (kind === 'fmt ' && size >= 16) byteRate = bytes.readUInt32LE(offset + 16);
    if (kind === 'data' && byteRate && size) return size / byteRate;
    offset += 8 + size + (size % 2);
  }
  throw new Error('The music asset has no usable PCM audio.');
}

// Adapt the whole arrangement first. Crops always read the same absolute performance,
// and the tempo filter preserves musical pitch for shorter or longer picture timelines.
export async function recordedMusicBed({ plan, dir, full, start, frames, rate, side, assets }) {
  const pick = soundtrackFor(plan);
  if (!pick?.asset) return null;
  const path = assets ? join(assets, pick.asset) : fileURLToPath(new URL('./assets/' + pick.asset, import.meta.url));
  const duration = waveDuration(await readFile(path));
  if (pick.syncedToPicture && Math.abs(duration - scoredDuration) > 1 / 48000) {
    throw new Error('The recorded performance does not match the approved picture master.');
  }
  const filters = [];
  if (!pick.syncedToPicture && Math.abs(duration - full) > 1 / 24) {
    let ratio = duration / full;
    while (ratio > 2) { filters.push('atempo=2'); ratio /= 2; }
    while (ratio < 0.5) { filters.push('atempo=0.5'); ratio *= 2; }
    filters.push('atempo=' + ratio.toFixed(9));
  }
  const pcm = join(dir, 'licensed-bed.pcm');
  await command(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', path, '-map', '0:a:0',
    ...(filters.length ? ['-af', filters.join(',')] : []), '-ac', '2', '-ar', String(rate), '-f', 's16le', '-y', pcm]);
  let bytes = await readFile(pcm);
  if (bytes.length < 4) throw new Error('The recorded music could not be decoded.');
  if (pick.syncedToPicture) bytes = fitTrainingPerformance(bytes, plan, rate);
  const first = Math.round(start * rate);
  const count = Math.min(frames, Math.floor(bytes.length / 4) - first);
  const mid = new Float32Array(frames);
  for (let i = 0; i < count; i++) {
    const offset = (first + i) * 4;
    const left = bytes.readInt16LE(offset) / 32768, right = bytes.readInt16LE(offset + 2) / 32768;
    mid[i] = (left + right) * 0.5;
    side[i] = (left - right) * 0.5;
  }
  return mid;
}
