import { muxInstagramSoundtrack, inspectInstagramMp4 } from './instagram-export.mjs';
import { prepareGpuSequence } from './editor-cues.mjs';
import { createPictureTiming, emphasizePicture } from './pixel-motion.mjs';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { command, ffmpeg, MediaError } from './process.mjs';
import { createPixelPlate, pixelBackground, scorePlateBackground } from './pixel-explainer.mjs';
import { createCutawayStage } from './cutaway-stage.mjs';
import { createGpuCutaway } from './gpu-cutaway.mjs';
import { createGpuCooling } from './gpu-cooling.mjs';
import { createModelTraining } from './model-training-picture.mjs';
import {loadArtDirection} from './art-direction.mjs';
import { designSound, mixOriginalCues, renderMusicBed } from './sound-design.mjs';
import { recordedMusicBed } from './recorded-bed.mjs';
import { soundtrackFor } from './training-soundtracks.mjs';

const W = 720,
  H = 1280,
  FPS = 24;
// Minimal Linux images often ship without any fonts. Keep captions available offline.
for (const fontFile of ['Barlow-Regular.ttf', 'Barlow-SemiBold.ttf']) {
  GlobalFonts.registerFromPath(fileURLToPath(new URL('./fonts/' + fontFile, import.meta.url)), 'Barlow');
}
const font = 'Arial, Helvetica Neue, DejaVu Sans, Barlow, sans-serif';
const bounded = (v, min, max) => Math.max(min, Math.min(max, v));
const smooth = (t) => {
  t = bounded(t, 0, 1);
  return t * t * (3 - 2 * t);
};
const validColor = (v) => /^#[0-9a-f]{6}$/i.test(v || '');
function ink(color) {
  const c = [1, 3, 5]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722 > 0.25 ? '#101010' : '#ffffff';
}
function wrap(ctx, value, maxWidth) {
  const result = [];
  let line = '';
  for (const word of String(value || '')
    .trim()
    .split(/\s+/u)) {
    const next = line ? line + ' ' + word : word;
    if (ctx.measureText(next).width <= maxWidth) {
      line = next;
      continue;
    }
    if (line) result.push(line);
    line = '';
    for (const char of word) {
      if (line && ctx.measureText(line + char).width > maxWidth) {
        result.push(line);
        line = '';
      }
      line += char;
    }
  }
  if (line) result.push(line);
  return result;
}
function typography(
  ctx,
  value,
  x,
  y,
  { width, maxHeight, fontSize, minSize = 20, weight = 'normal', lineHeight = 1.1 }
) {
  let size = fontSize,
    lines;
  for (; size >= minSize; size -= 2) {
    ctx.font = weight + ' ' + size + 'px ' + font;
    lines = wrap(ctx, value, width);
    if (lines.length * size * lineHeight <= maxHeight) break;
  }
  size = Math.max(size, minSize);
  ctx.font = weight + ' ' + size + 'px ' + font;
  lines = wrap(ctx, value, width);
  let yy = y;
  for (const line of lines) {
    ctx.fillText(line, x, yy, width);
    yy += size * lineHeight;
  }
  return yy;
}
function pathFor(ctx, m, w, h) {
  ctx.beginPath();
  switch (m.shape) {
    case 'ellipse':
    case 'ring':
      ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, 2 * Math.PI);
      break;
    case 'triangle':
      ctx.moveTo(0, -h / 2);
      ctx.lineTo(w / 2, h / 2);
      ctx.lineTo(-w / 2, h / 2);
      ctx.closePath();
      break;
    case 'capsule':
      ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) * 0.49);
      break;
    case 'line':
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(w / 2, 0);
      break;
    case 'arc':
      ctx.ellipse(0, 0, w / 2, h / 2, 0, 0.08 * Math.PI, 1.05 * Math.PI);
      break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const radius = i % 2 ? 0.44 : 1,
          angle = (i * Math.PI) / 5 - Math.PI / 2;
        const x = Math.cos(angle) * w * 0.5 * radius,
          y = Math.sin(angle) * h * 0.5 * radius;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.closePath();
      break;
    default:
      ctx.rect(-w / 2, -h / 2, w, h);
  }
}
function fillMark(ctx, mark, w, h) {
  ctx.fillStyle = ctx.strokeStyle = validColor(mark.color) ? mark.color : '#f5f4ec';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  pathFor(ctx, mark, w, h);
  if (['ring', 'line', 'arc'].includes(mark.shape)) {
    const base = mark.shape === 'line' ? h : Math.min(w, h) * 0.1;
    ctx.lineWidth = bounded(base, 1, Math.max(2, w * 0.18));
    ctx.stroke();
  } else ctx.fill();
}
function illustration(ctx, scene, local, progress) {
  const scale = 5.8,
    enter = smooth(local / 0.55);
  const movement = {
    rise: [0, 22 * (1 - enter) - 12 * progress, 0, 1],
    orbit: [
      Math.sin(progress * Math.PI * 2) * 13,
      -Math.cos(progress * Math.PI * 2) * 6,
      Math.sin(progress * Math.PI * 2) * 0.025,
      1
    ],
    slide: [28 * (1 - enter) - 10 * progress, 0, 0, 1],
    pulse: [0, 0, 0, 1 + Math.sin(progress * Math.PI) * 0.045]
  }[scene.motif] || [0, 0, 0, 1];
  ctx.save();
  ctx.translate(W / 2 + movement[0], H * 0.397 + movement[1]);
  ctx.rotate(movement[2]);
  ctx.scale(movement[3], movement[3]);
  for (const mark of scene.marks || []) {
    const w = Math.max(2, Math.min(135, mark.w || 10) * scale),
      h = Math.max(2, Math.min(135, mark.h || 10) * scale);
    ctx.save();
    ctx.translate((mark.x - 50) * scale, (mark.y - 50) * scale);
    ctx.rotate(((mark.rotation || 0) * Math.PI) / 180);
    ctx.fillStyle = ctx.strokeStyle = validColor(mark.color) ? mark.color : '#f5f4ec';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    pathFor(ctx, mark, w, h);
    if (['ring', 'line', 'arc'].includes(mark.shape)) {
      ctx.lineWidth = mark.shape === 'line' ? bounded(h, 3, 22) : bounded(Math.min(w, h) * 0.1, 3, 16);
      ctx.stroke();
    } else ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}
function paintPixel(ctx, plan, scene, index, progress, local, time, openingTitle, drawPlate) {
  const bg = pixelBackground(plan.diagram);
  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#a1b4bc';
  ctx.font = '600 23px Barlow';
  const subject = {
    'peristaltic-pump': 'PERISTALTIC PUMP',
    'gradient-descent': 'GRADIENT DESCENT',
    'gpu-parallel-lanes': 'INSIDE THE GPU',
    'cpu-instruction': 'INSIDE THE CPU'
  }[plan.diagram];
  ctx.fillText(subject || String(plan.handle || '').toUpperCase(), 48, 58, W - 96);
  ctx.fillStyle = '#f5f0e4';
  typography(ctx, index === 0 && openingTitle !== undefined ? openingTitle : scene.headline, 46, 107, {
    width: W - 92,
    maxHeight: 149,
    fontSize: 68,
    minSize: 31,
    weight: 'bold',
    lineHeight: 1.02
  });
  drawPlate(ctx, scene, index, progress, local, time);
  ctx.fillStyle = '#a7b8bf';
  ctx.fillRect(48, 936, W - 96, 1);
  ctx.fillStyle = '#f5f0e4';
  typography(ctx, scene.detail, 48, 965, {
    width: W - 96,
    maxHeight: 200,
    fontSize: 45,
    minSize: 26,
    lineHeight: 1.14
  });
  if (subject && plan.handle) {
    ctx.fillStyle = '#a1b4bc';
    ctx.font = '600 25px Barlow';
    ctx.fillText(String(plan.handle), 48, 1173, W - 96);
  }
  ctx.restore();
}
function translatedBeat(ctx, plan, index, local, time, titleEdit, drawPlate, stage, pictureTiming) {
  if (stage) {
    const scene = plan.scenes[index];
    stage(ctx, scene, index, bounded(local / scene.duration, 0, 1), local, time, titleEdit);
    return;
  }
  const scene = plan.scenes[index],
    v = scene.presentation;
  const p = bounded(local / scene.duration, 0, 1),
    background = plan.visualMode === 'pixel-score' ? scorePlateBackground(scene)
      : validColor(scene.color) ? scene.color : '#1c2930';
  const light = ink(background);
  ctx.save();
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, W, H);
  // The original shot's framing and overlay placement determine the space available for art.
  const showCaption =
    (v.labels === 'caption' || v.labels === 'parts-and-caption') &&
    v.overlay !== 'none' &&
    p >= v.labelDelay;
  const edited = index === 0 && titleEdit !== undefined;
  const overlay = (edited && v.overlay === 'none') || (plan.visualMode === 'pixel-score' && v.overlay === 'center')
    ? 'top' : v.overlay;
  const hasCopy = showCaption || edited;
  const trackingDie = plan.visualMode === 'pixel-score' && v.view === 'dispatch';
  const width = trackingDie ? 704 : v.framing === 'wide' ? 600 : 704;
  const height = (width * 148) / 160;
  const center = hasCopy && overlay === 'top' ? 735 : hasCopy && overlay === 'bottom' ? 492 : 625;
  const zoom = (v.framing === 'detail' ? 1.26 : 1) + (v.camera === 'move-in' ? 0.17 * p : 0);
  const pan = v.camera === 'pan-left' ? 0.22 * (1 - p) : v.camera === 'pan-right' ? 0.22 * p : 0;
  const frame = {
    width,
    x: (W - width) / 2,
    y: center - height / 2,
    zoom,
    focusX: bounded(v.focusX + pan, 0, 1),
    focusY: v.focusY
  };
  const motionTime =
    plan.scenes.slice(0, index).reduce((t, s) => t + s.duration * (s.presentation.motionRate ?? 1), 0) +
    local * (v.motionRate ?? 1);
  if (drawPlate) drawPlate(ctx, scene, index, p, local, motionTime, frame, time);
  else {
    ctx.save();
    ctx.translate(W / 2, center);
    const scale = (width / 654) * zoom;
    ctx.scale(scale, scale);
    ctx.translate(-W / 2 + (0.5 - frame.focusX) * 130, -H * 0.397 + (0.5 - frame.focusY) * 100);
    const timing = pictureTiming?.(index, local);
    emphasizePicture(ctx, timing?.accent, W / 2, H * 0.397);
    illustration(ctx, scene, timing?.local ?? local, timing?.progress ?? p);
    ctx.restore();
  }
  if (hasCopy) {
    const y =
      overlay === 'bottom'
        ? 935
        : overlay === 'center'
          ? 578
          : (v.readouts || []).some((r) => r.corner.startsWith('top'))
            ? 145
            : 92;
    const heading = edited ? titleEdit : scene.headline;
    ctx.textBaseline = 'top';
    if (overlay === 'center') {
      ctx.fillStyle = background;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(39, y - 12, W - 78, 145);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = light;
    ctx.textAlign = v.align || 'left';
    const anchor = ctx.textAlign === 'center' ? W / 2 : ctx.textAlign === 'right' ? W - 48 : 48;
    const bottom = typography(ctx, heading, anchor, y, {
      width: W - 96,
      maxHeight: 127,
      fontSize: 56,
      minSize: 29,
      weight: 'bold',
      lineHeight: 1.04
    });
    if (scene.detail && showCaption)
      typography(ctx, scene.detail, anchor, bottom + 9, {
        width: W - 96,
        maxHeight: 106,
        fontSize: 33,
        minSize: 23,
        lineHeight: 1.1
      });
  }
  ctx.textAlign = 'left';
  for (const [i, r] of (v.readouts || []).entries()) {
    if (p < r.appear) continue;
    const left = r.corner.endsWith('left');
    const repeated = i > 0 && v.readouts[0].corner === r.corner;
    const top = r.corner.startsWith('top');
    const label = String(r.label || '').toUpperCase(),
      value = String(r.value || '');
    ctx.font = '600 24px Barlow';
    const size = Math.min(
      292,
      Math.max(76, Math.ceil(Math.max(ctx.measureText(label).width, ctx.measureText(value).width) + 28))
    );
    const xx = left ? 36 : W - 36 - size,
      yy = top ? 37 + (repeated ? 85 : 0) : H - 120 - (repeated ? 85 : 0);
    ctx.fillStyle = light;
    ctx.globalAlpha = 0.93;
    ctx.fillRect(xx, yy, size, 69);
    ctx.globalAlpha = 1;
    ctx.fillStyle = background;
    ctx.textBaseline = 'top';
    ctx.font = '600 17px Barlow';
    ctx.fillText(label, xx + 12, yy + 7, size - 24);
    ctx.font = '600 26px Barlow';
    ctx.fillText(value, xx + 12, yy + 30, size - 24);
  }
  ctx.restore();
}
function paintTranslated(ctx, plan, index, local, time, titleEdit, drawPlate, stage, pictureTiming) {
  const v = plan.scenes[index].presentation;
  if (index === 0 || v.reveal === 'cut' || local >= v.transitionSeconds) {
    translatedBeat(ctx, plan, index, local, time, titleEdit, drawPlate, stage, pictureTiming);
    return;
  }
  const previous = plan.scenes[index - 1];
  translatedBeat(
    ctx,
    plan,
    index - 1,
    Math.max(0, previous.duration - 1 / FPS),
    time - local - 1 / FPS,
    titleEdit,
    drawPlate,
    stage,
    pictureTiming
  );
  const entering = smooth(local / Math.max(0.01, v.transitionSeconds));
  ctx.save();
  if (v.reveal === 'wipe') {
    ctx.beginPath();
    ctx.rect(0, 0, W * entering, H);
    ctx.clip();
  } else {
    ctx.globalAlpha = entering;
    if (v.reveal === 'push-in') {
      const scale = 1 + 0.1 * (1 - entering);
      ctx.translate(W / 2, H / 2);
      ctx.scale(scale, scale);
      ctx.translate(-W / 2, -H / 2);
    }
  }
  translatedBeat(ctx, plan, index, local, time, titleEdit, drawPlate, stage, pictureTiming);
  ctx.restore();
}

function paint(ctx, plan, time, openingTitle, drawPlate, stage, pictureTiming) {
  let index = 0,
    local = time;
  while (index < plan.scenes.length - 1 && local >= plan.scenes[index].duration) {
    local -= plan.scenes[index].duration;
    index++;
  }
  const scene = plan.scenes[index],
    progress = bounded(local / scene.duration, 0, 1),
    background = validColor(scene.color) ? scene.color : '#17222a',
    foreground = ink(background);
  if ((plan.visualTreatment === 'gpu-cooling' || plan.visualTreatment === 'model-training') && stage) {
    stage(ctx, scene, index, progress, local, time, openingTitle);
    return;
  }
  if (scene.presentation && plan.formatMapping) {
    paintTranslated(ctx, plan, index, local, time, openingTitle, drawPlate, stage, pictureTiming);
    return;
  }
  if (stage) {
    stage(ctx, scene, index, progress, local, time, openingTitle);
    return;
  }
  if (drawPlate) {
    paintPixel(ctx, plan, scene, index, progress, local, time, openingTitle, drawPlate);
    return;
  }
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, W, H);
  const timing = pictureTiming?.(index, local);
  ctx.save();
  emphasizePicture(ctx, timing?.accent, W / 2, H / 2);
  illustration(ctx, scene, timing?.local ?? local, timing?.progress ?? progress);
  ctx.restore();
  ctx.save();
  ctx.textBaseline = 'top';
  ctx.fillStyle = foreground;
  if (plan.handle) {
    ctx.globalAlpha = 0.88;
    ctx.font = '600 26px ' + font;
    ctx.fillText(String(plan.handle).slice(0, 60), 48, 65, W - 100);
  }
  ctx.globalAlpha = 1;
  const textY = H * 0.66 + (1 - smooth((local + 0.18) / 0.45)) * 16;
  const after = typography(
    ctx,
    index === 0 && openingTitle !== undefined ? openingTitle : scene.headline,
    48,
    textY,
    { width: W - 96, maxHeight: 226, fontSize: 75, minSize: 28, weight: 'bold', lineHeight: 1.04 }
  );
  ctx.globalAlpha = 0.94;
  typography(ctx, scene.detail, 50, after + 15, {
    width: W - 112,
    maxHeight: Math.max(66, H - after - 81),
    fontSize: 35,
    minSize: 22,
    lineHeight: 1.18
  });
  ctx.restore();
}
function scoreSample(t, boundaries) {
  const roots = [196, 246.94, 220, 164.81, 196];
  let i = 0;
  while (i < boundaries.length - 1 && t >= boundaries[i + 1]) i++;
  const phase = t - boundaries[i],
    root = roots[i % roots.length],
    beat = phase % 0.6;
  const chime = Math.sin(2 * Math.PI * root * 2 * t) * Math.exp(-beat * 7.5) * 0.045;
  const pad = (Math.sin(2 * Math.PI * root * t) + 0.4 * Math.sin(2 * Math.PI * root * 1.5 * t)) * 0.022;
  return (chime + pad) * Math.min(1, phase / 0.06);
}
export async function composeAudio(plan, dir, full, trimStart = 0, trimEnd = 0, assets) {
  let sound = designSound(plan);
  const soundtrack = soundtrackFor(plan);
  let sampleRate = sound.score && soundtrack?.asset ? 48000 : 24000;
  const audibleDuration = full - trimStart - trimEnd;
  let frames = Math.ceil(audibleDuration * sampleRate);
  let side = sound.score ? new Float32Array(frames) : undefined;
  let musicBed, fallbackSoundtrack;
  if (sound.score && soundtrack?.asset) {
    try {
      musicBed = await recordedMusicBed({ plan, dir, full, start: trimStart, frames, rate: sampleRate, side, assets });
    } catch {
      if (plan.soundtrackSelected) {
        throw new MediaError('music_unavailable', soundtrack.label + ' is unavailable on this runner. Update its music assets and retry, or choose the original score.');
      }
      fallbackSoundtrack = plan.trainingSoundtrack;
      plan = { ...plan, trainingSoundtrack: 'original' };
      sound = designSound(plan);
      sampleRate = 24000;
      frames = Math.ceil(audibleDuration * sampleRate);
      side = sound.score ? new Float32Array(frames) : undefined;
    }
  }
  musicBed ??= sound.score ? renderMusicBed(plan, sampleRate, trimStart, frames, side) : null;
  const boundaries = [];
  let position = 0;
  plan.scenes.forEach((s) => {
    boundaries.push(position);
    position += s.duration;
  });
  const voices = [];
  const noVoice = process.env.REEL_NARRATION === 'off' || sound.mode !== 'narration';
  for (let i = 0; i < plan.scenes.length && !noVoice; i++) {
    const scene = plan.scenes[i],
      text = (scene.narration ?? [scene.headline, scene.detail].filter(Boolean).join('. ')).slice(0, 330);
    if (!text.trim()) continue;
    const file = path.join(dir, 'voice-' + i + (process.platform === 'darwin' ? '.aiff' : '.wav'));
    try {
      const executable = process.platform === 'darwin' ? 'say' : 'espeak-ng';
      const args =
        process.platform === 'darwin'
          ? ['-r', '175', '-o', file, '--', text]
          : ['-s', '172', '-w', file, '--', text];
      const tts = await command(executable, args, { timeout: 15000, allowFailure: true });
      if (tts.code !== 0) continue;
      const pcm = path.join(dir, 'voice-' + i + '.pcm');
      const decoded = await command(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-nostdin',
          '-i',
          file,
          '-vn',
          '-ar',
          String(sampleRate),
          '-ac',
          '1',
          '-f',
          's16le',
          '-y',
          pcm
        ],
        { timeout: 10000, allowFailure: true }
      );
      if (decoded.code !== 0) continue;
      const data = await readFile(pcm),
        n = Math.floor(data.length / 2);
      if (!n || !data.some((v) => v !== 0)) continue;
      const seconds = n / sampleRate;
      // Preserve an intelligible voice: up to 1.45× playback for short scenes,
      // otherwise retain the original score and on-screen copy for that scene.
      const available = Math.max(0.5, scene.duration - 0.24);
      if (seconds / available > 1.45) continue;
      const speed = Math.max(1, seconds / available);
      voices.push({ start: boundaries[i] + 0.08, samples: n, data, speed, duration: seconds / speed });
    } catch {
      /* System speech is optional; the original instrumental track is portable. */
    }
  }
  if (plan.visualTreatment === 'model-training' && plan.trainingSoundtrack === 'speech-only' && !voices.length)
    throw new MediaError('narration_unavailable', 'This runner could not produce the requested speech track. Enable its narration voice and retry.');
  const channels = musicBed ? 2 : 1;
  const audio = Buffer.alloc(44 + frames * channels * 2);
  audio.write('RIFF');
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(channels, 22);
  audio.writeUInt32LE(sampleRate, 24);
  audio.writeUInt32LE(sampleRate * channels * 2, 28);
  audio.writeUInt16LE(channels * 2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(frames * channels * 2, 40);
  const foley = mixOriginalCues(sound.cues, sampleRate, trimStart, frames);
  let duck = 1;
  for (let f = 0; f < frames; f++) {
    const t = f / sampleRate + trimStart,
      voice = voices.find((v) => t >= v.start && t < v.start + v.duration);
    const bed = (musicBed ? musicBed[f] : sound.score ? scoreSample(t, boundaries) : 0) + foley[f];
    const target = voice ? (musicBed ? 0.24 : 0.55) : 1;
    duck += (target - duck) * (duck > target ? 1 / (sampleRate * 0.015) : 1 / (sampleRate * 0.12));
    let center = bed * duck;
    if (voice) {
      const sampleIndex = Math.min(
        voice.samples - 1,
        Math.floor((t - voice.start) * sampleRate * voice.speed)
      );
      center += (voice.data.readInt16LE(sampleIndex * 2) / 32768) * 0.84;
    }
    const envelope = Math.min(1, f / (sampleRate * 0.024), (frames - f) / (sampleRate * 0.075));
    for (let ch = 0; ch < channels; ch++) {
      const sample = center + (musicBed ? side[f] * duck * (ch === 0 ? 1 : -1) : 0);
      audio.writeInt16LE(
        Math.round(bounded(sample * envelope, -0.97, 0.97) * 32766),
        44 + 2 * (f * channels + ch)
      );
    }
  }
  const output = path.join(dir, 'score.wav');
  await writeFile(output, audio);
  return {
    output,
    channels,
    ...(fallbackSoundtrack ? { fallbackSoundtrack } : {}),
    kind:
      sound.mode === 'quiet'
        ? 'quiet'
        : voices.length
          ? sound.score
            ? 'narration-and-score'
            : 'narration-and-effects'
          : sound.score
            ? soundtrackFor(plan)?.asset ? 'recorded-score' : 'original-score'
            : 'original-effects'
  };
}

export async function remixTrainingSoundtrack({ plan, workDir, outputPath, picture, trimStart = 0, trimEnd = 0 }) {
  if (plan.visualTreatment !== 'model-training') throw new MediaError('plan_invalid', 'Choose a model-training draft for the soundtrack comparison.');
  const full = plan.scenes.reduce((total, scene) => total + scene.duration, 0);
  const duration = full - trimStart - trimEnd;
  const stored = inspectInstagramMp4(picture);
  if (duration < 0.5 || Math.abs(stored.duration - duration) > 0.15)
    throw new MediaError('picture_changed', 'The saved video length does not match the reviewed trim. Reopen its latest draft.');
  const scratch = await mkdtemp(path.join(workDir, 'soundtrack-'));
  try {
    const source = path.join(scratch, 'picture.mp4'), encoded = path.join(scratch, 'audio.m4a');
    await writeFile(source, picture, { mode: 0o600 });
    const mix = await composeAudio(plan, scratch, full, trimStart, trimEnd);
    await muxInstagramSoundtrack(source, mix.output, encoded, outputPath, stored.duration);
    return { outputPath, duration, audio: mix.kind };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function renderDraft({
  plan,
  workDir,
  outputPath,
  trimStart = 0,
  trimEnd = 0,
  overlayTitle,
  visualAssets
}) {
  if (
    !Array.isArray(plan?.scenes) ||
    !plan.scenes.length ||
    plan.scenes.length > 10 ||
    plan.scenes.some(
      (s) =>
        !(s.duration > 0 && s.duration <= (plan.formatMapping ? 80 : 15)) ||
        !Array.isArray(s.marks) ||
        s.marks.length > 30
    )
  ) {
    throw new MediaError('plan_invalid', 'A valid illustrated scene plan is required to render.');
  }
  plan = prepareGpuSequence(plan);
  const full = plan.scenes.reduce((n, s) => n + Number(s.duration), 0);
  trimStart = Number(trimStart);
  trimEnd = Number(trimEnd);
  if (
    !Number.isFinite(trimStart) ||
    !Number.isFinite(trimEnd) ||
    trimStart < 0 ||
    trimEnd < 0 ||
    full - trimStart - trimEnd < 0.5 ||
    full > 80
  )
    throw new MediaError(
      'invalid_trim',
      'Keep at least half a second of the draft and use a valid trim range.'
    );
  const output = path.resolve(outputPath);
  await mkdir(path.resolve(workDir || path.dirname(output)), { recursive: true });
  await mkdir(path.dirname(output), { recursive: true });
  // Put the pending MP4 on the destination filesystem so replacement is atomic.
  const temp = await mkdtemp(path.join(path.dirname(output), '.render-'));
  let encoder;
  try {
    const audioPlan =
      typeof overlayTitle === 'string'
        ? {
            ...plan,
            scenes: plan.scenes.map((s, i) => (i ? s : { ...s, headline: overlayTitle.slice(0, 110) }))
          }
        : plan;
    const audio = await composeAudio(audioPlan, temp, full, trimStart, trimEnd);
    const duration = full - trimStart - trimEnd,
      frames = Math.ceil(duration * FPS - 1e-6),
      canvas = createCanvas(W, H),
      ctx = canvas.getContext('2d');
    const pixelScore = plan.visualMode === 'pixel-score';
    const gpuCooling = plan.visualTreatment === 'gpu-cooling';
    const modelTraining = plan.visualTreatment === 'model-training';
    const machineCutaway = plan.visualTreatment === 'machine-cutaway' && plan.diagram === 'gpu-parallel-lanes';
    const drawPlate = !gpuCooling && !modelTraining && (pixelScore || plan.format === 'pixel-explainer') ? createPixelPlate(plan, fillMark) : null;
    const artwork = pixelScore || machineCutaway || gpuCooling || modelTraining ? null : visualAssets ?? (await loadArtDirection(plan, workDir));
    const pictureTiming = createPictureTiming(plan);
    const baseStage = modelTraining ? await createModelTraining(plan) : gpuCooling ? await createGpuCooling(plan) : machineCutaway ? await createGpuCutaway(plan) :
      !pixelScore && (artwork || (plan.format === 'pixel-explainer' && plan.formatMapping))
        ? createCutawayStage(plan, artwork, drawPlate)
        : null;
    // Keep the selected artwork and camera; only their movement and accent follow the account clock.
    const stage = baseStage && pictureTiming && !machineCutaway && !gpuCooling && !modelTraining ? (out, scene, index, p, local, time, title) => {
      const timing = pictureTiming(index, local);
      out.save();
      const drawsOwnPlate = !artwork && drawPlate && !['cpu-instruction', 'gpu-parallel-lanes'].includes(plan.diagram);
      if (!drawsOwnPlate) emphasizePicture(out, timing.accent, W / 2, H / 2);
      baseStage(out, scene, index, timing.progress, local, timing.time, title);
      out.restore();
    } : baseStage;
    const temporary = path.join(temp, 'draft.mp4');
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-threads',
      '2',
      '-f',
      'rawvideo',
      '-pixel_format',
      'rgba',
      '-video_size',
      W + 'x' + H,
      '-framerate',
      String(FPS),
      '-i',
      'pipe:0',
      '-map',
      '0:v:0',
      '-c:v',
      'libx264',
      '-profile:v',
      'main',
      '-level',
      '3.1',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'veryfast',
      '-threads',
      '2',
      '-crf',
      '20',
      '-t',
      duration.toFixed(3),
      '-y',
      temporary
    ];
    encoder = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    encoder.stdin.on('error', () => {});
    encoder.stderr.resume();
    const closed = once(encoder, 'close');
    // Observe errors even if the encoder terminates before the first frame.
    closed.catch(() => {});
    for (let i = 0; i < frames; i++) {
      paint(
        ctx,
        plan,
        i / FPS + trimStart,
        typeof overlayTitle === 'string' ? overlayTitle.slice(0, 110) : undefined,
        drawPlate,
        stage,
        pictureTiming
      );
      const rgba = canvas.data();
      // Waiting for the write callback also keeps the canvas pixel view stable.
      await new Promise((resolve, reject) =>
        encoder.stdin.write(rgba, (e) => (e ? reject(e) : resolve()))
      );
    }
    encoder.stdin.end();
    const [status] = await closed;
    if (status !== 0)
      throw new MediaError('render_failed', 'The MP4 encoder could not complete the draft.');
    const ready = path.join(temp, 'ready.mp4');
    const encodedAudio = path.join(temp, 'sound.m4a');
    await muxInstagramSoundtrack(temporary, audio.output, encodedAudio, ready, duration);
    await rename(ready, output);
    return {
      outputPath: output,
      duration: Number(duration.toFixed(3)),
      width: W,
      height: H,
      audio: audio.kind,
      ...(audio.fallbackSoundtrack ? { fallbackSoundtrack: audio.fallbackSoundtrack } : {})
    };
  } finally {
    if (encoder && encoder.exitCode === null) encoder.kill('SIGKILL');
    await rm(temp, { recursive: true, force: true });
  }
}
