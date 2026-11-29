import { trainingFoley, mixTrainingFoley, renderTrainingScore } from './model-training-score.mjs';
import { trainingTimeline } from './model-training-timeline.mjs';
import { soundtrackFor } from './training-soundtracks.mjs';
import { coolingFoley, mixCoolingFoley, renderCoolingScore } from './gpu-cooling-score.mjs';
import { machineTreatment, cutawayFoley, mixCutawayFoley, renderCutawayScore } from './machine-score.mjs';
import { createCueSheet } from './editor-cues.mjs';
import { originalInstrumental } from './instrumental-score.mjs';

// Original foley only. The source contributes timings and classified event types.
const hasSpeech = /\b(?:speech|speaking|talking|conversation|narration|whispering|monologue)\b/i;
const hasMechanics =
  /(?:drill|mechanic|mechanism|motor|engine|power tool|screwdriver|ratchet|gears?|click|clack|tapp?ing|ticking|rattle|impact|thud|buzz|whir|grind|swoosh|whoosh|keyboard|typing|electronic beep|sound effect|tools?\b)/i;
const tau = Math.PI * 2;
const range = (value, min, max) => Math.max(min, Math.min(max, value));

const isMusic = (e) =>
  typeof e?.label === 'string' && /\bmusic(?:al)?\b/i.test(e.label) && e.confidence >= 0.5;
export function selectSound(plan) {
  const evidence = plan.formatMapping?.audioEvidence || {};
  const measured = evidence.status === 'analyzed';
  const events =
    measured && Array.isArray(evidence.events)
      ? evidence.events.filter((e) => e && e.confidence >= 0.38 && e.end > e.start)
      : [];
  const speech =
    measured &&
    (Boolean(evidence.transcript?.trim()) ||
      evidence.segments?.some((s) => s.text?.trim()) ||
      events.some((e) => hasSpeech.test(e.label)));
  const effects = events.some((e) => hasMechanics.test(e.label));
  const music = events.some(isMusic);
  const silent = ['silent', 'no_track'].includes(evidence.status);
  const requested = plan.voiceover;
  let mode = plan.audioMode === 'quiet' ? 'quiet' : plan.audioMode === 'score' ? 'score' : 'narration';
  if (silent) mode = 'quiet';
  else if (music && !speech) mode = 'score';
  else if (effects && !speech) mode = 'effects';
  else if (speech && mode !== 'quiet') mode = 'narration';
  const preference = ['quiet', 'narration', 'score'].includes(plan.soundPreference)
    ? plan.soundPreference
    : null;
  if (preference) mode = preference;
  if (requested === 'on') mode = 'narration';
  if (requested === 'off' && mode === 'narration') mode = effects ? 'effects' : 'score';
  const soundtrack = soundtrackFor(plan);
  const speechOnly = soundtrack && plan.trainingSoundtrack === 'speech-only';
  const forceMusic = plan.soundtrackSelected === true && !!soundtrack && (Boolean(soundtrack.asset) || plan.trainingSoundtrack === 'original');
  if (speechOnly) mode = 'narration';
  else if (forceMusic && (mode === 'quiet' || mode === 'effects')) mode = 'score';
  return {
    mode,
    score: !(soundtrack && (speechOnly || plan.trainingSoundtrack === 'off')) &&
      (forceMusic || (mode !== 'quiet' && mode !== 'effects' && preference !== 'quiet' &&
        (preference === 'score' || (!silent && (music || !(effects && mode === 'narration')))))),
    musicOnly: music && !effects && !speech,
    effects,
    events
  };
}
export function designSound(plan) {
  const { mode, score, effects, events } = selectSound(plan);
  if (mode === 'quiet') return { mode, score, cues: [] };
  const cues = [];
  const total = plan.scenes.reduce((sum, s) => sum + s.duration, 0);
  function add(at, kind, length, gain, pitch) {
    if (at < 0 || at >= total || !Number.isFinite(at)) return;
    const cue = {
      at,
      kind,
      length: Math.min(length, total - at),
      gain,
      pitch,
      seed: 1 + (cues.length + 1) * 8191
    };
    cues.push(cue);
    return cue;
  }
  const gpu = plan.diagram === 'gpu-parallel-lanes',
    cpu = plan.diagram === 'cpu-instruction';
  if (plan.visualTreatment === 'model-training') {
    if (plan.trainingSoundtrack === 'speech-only') return { mode, score: false, cues: [] };
    if (soundtrackFor(plan)?.syncedToPicture) return { mode, score, cues: [] };
    if ((soundtrackFor(plan)?.asset && score) || plan.trainingSoundtrack === 'off') {
      const gestures = { launch: ['air', 0.1, 0.075, 320], miss: ['roller', 0.09, 0.11, 115],
        bias: ['soft-tap', 0.06, 0.085, 265], catch: ['latch', 0.12, 0.15, 210] };
      for (const event of trainingTimeline(plan).cues) {
        const spec = gestures[event.event];
        if (!spec) continue;
        const [kind, length, gain, pitch] = spec;
        const cue = add(event.at, kind, length, gain * (mode === 'narration' ? 0.5 : 1), pitch);
        if (cue) cue.event = event.event;
      }
      return { mode, score, cues };
    }
    return { mode, score, cues: trainingFoley(plan, mode) };
  }
  if (plan.visualTreatment === 'gpu-cooling') return { mode, score, cues: coolingFoley(plan, mode) };
  const sheet = createCueSheet(plan);
  if (machineTreatment(plan)) return {mode, score, cues:cutawayFoley(sheet.cues,mode,total)};
  if (sheet.cues.length) {
    const strength = mode === 'narration' ? 0.66 : 1;
    const specs = {
      hook: ['contact', 0.08, 0.18, 310],
      'cooler-unlatch': ['latch', 0.1, 0.47, 560],
      'cooler-lift': ['latch', 0.13, 0.44, 245],
      'packet-launch': ['contact', 0.1, 0.34, 530],
      'lane-ignite': ['contact', 0.11, 0.36, 670],
      compute: ['latch', 0.1, 0.34, 345],
      'output-write': ['ring', 0.13, 0.42, 587.33],
      'pixel-reveal': ['ring', 0.3, 0.47, 587.33],
      resolve: ['latch', 0.11, 0.36, 237],
      fetch: ['contact', 0.09, 0.33, 430],
      decode: ['contact', 0.09, 0.34, 535],
      'register-read': ['latch', 0.1, 0.38, 490],
      writeback: ['ring', 0.13, 0.42, 659.26],
      'result-reveal': ['ring', 0.3, 0.46, 659.26],
      'roller-pinch': ['roller', 0.09, 0.24, 137],
      'shot-emphasis': ['soft-tap', 0.063, 0.12, 362]
    };
    for (const cue of sheet.cues) {
      const spec = specs[cue.event];
      if (!spec) continue;
      const [kind, length, gain, pitch] = spec;
      // Compression and editorial taps keep a fixed timbre. The pitched rise belongs to chip work.
      const semitone = kind === 'roller' || kind === 'soft-tap' ? 0 : [0, 5, 7, 12][cue.index % 4];
      const soundCue = add(cue.at, kind, length, gain * strength, pitch * 2 ** (semitone / 12));
      if (soundCue) Object.assign(soundCue, { event: cue.event, index: cue.index, frame: cue.frame });
    }
    return { mode, score, cues };
  }
  function pulse(at, phase, gain) {
    if (gpu) {
      // Parallel lanes "light" in a compact three-tick spread; a fourth tone resolves on result.
      [0, 0.022, 0.044].forEach((offset, i) =>
        add(at + offset, 'contact', 0.078, gain * 0.57, 460 + i * 170)
      );
      if (phase === 'result') add(at + 0.052, 'ring', 0.16, gain * 0.52, 820);
    } else if (cpu) {
      add(at, 'latch', 0.088, gain, phase === 'operation' ? 320 : 420);
      add(at + 0.095, 'contact', 0.065, gain * 0.57, phase === 'result' ? 760 : 560);
    } else add(at, 'contact', 0.095, gain, phase === 'result' ? 640 : 420);
  }
  let at = 0;
  const markers = [];
  for (const scene of plan.scenes) {
    const end = at + scene.duration;
    if (Number.isFinite(scene.sourceStart)) {
      const phase = scene.presentation?.phase || '';
      const cut = at + 0.035;
      pulse(cut, phase, mode === 'effects' ? 0.22 : 0.11);
      markers.push(cut);
      const reveal = scene.presentation?.reveal;
      if (['dissolve', 'wipe', 'push-in'].includes(reveal)) {
        add(
          at + 0.015,
          'air',
          range(scene.presentation?.transitionSeconds || 0.2, 0.1, 0.38),
          mode === 'effects' ? 0.075 : 0.036,
          gpu ? 580 : 350
        );
      }
      const delay = scene.presentation?.labelDelay;
      if (
        Number.isFinite(delay) &&
        delay >= 0.18 &&
        at + delay * scene.duration < end - 0.12 &&
        scene.presentation?.labels !== 'none'
      ) {
        add(at + delay * scene.duration, 'contact', 0.055, 0.065, gpu ? 980 : 580);
      }
    }
    if (effects && Number.isFinite(scene.sourceStart) && scene.sourceEnd > scene.sourceStart) {
      let lastMechanical = -Infinity;
      for (const event of events) {
        if (
          !/(?:motor|engine|drill|buzz|whir)/i.test(event.label) ||
          event.start < scene.sourceStart ||
          event.start >= scene.sourceEnd
        )
          continue;
        const stretch = scene.duration / (scene.sourceEnd - scene.sourceStart);
        const onset = at + (event.start - scene.sourceStart) * stretch;
        if (onset - lastMechanical < 0.85) continue;
        add(
          onset,
          'motor',
          range((event.end - event.start) * stretch, 0.1, Math.min(0.72, end - onset)),
          0.095,
          gpu ? 96 : 68
        );
        lastMechanical = onset;
      }
    }
    at = end;
  }
  let last = -1;
  for (const time of [...(plan.audioCues || [])].filter(Number.isFinite).sort((a, b) => a - b)) {
    if (time - last < 0.27 || markers.some((mark) => Math.abs(mark - time) < 0.16)) continue;
    // Short synthetic impulses preserve measured attack positions without using source recordings.
    pulse(time, 'operation', mode === 'effects' ? 0.12 : 0.058);
    last = time;
  }
  return { mode, score, cues: cues.sort((a, b) => a.at - b.at) };
}

// Build only the samples a cue occupies. Cropping preserves its original envelope and phase.
export function mixOriginalCues(cues, sampleRate, start, frames) {
  const pcm = new Float32Array(frames);
  const firstFrame = Math.round(start * sampleRate);
  for (const cue of cues) {
    if (cue.training) {
      mixTrainingFoley(pcm, cue, sampleRate, firstFrame);
      continue;
    }
    if (cue.cooling) {
      mixCoolingFoley(pcm, cue, sampleRate, firstFrame);
      continue;
    }
    if (cue.machine) { mixCutawayFoley(pcm,cue,sampleRate,firstFrame); continue; }
    const origin = Math.round(cue.at * sampleRate),
      length = Math.ceil(cue.length * sampleRate);
    const localStart = Math.max(0, firstFrame - origin),
      localEnd = Math.min(length, firstFrame + frames - origin);
    if (localStart >= localEnd) continue;
    let random = cue.seed | 0,
      smoothed = 0;
    for (let i = 0; i < localEnd; i++) {
      random = (Math.imul(1664525, random) + 1013904223) | 0;
      const noise = (random >>> 0) / 2147483648 - 1;
      smoothed += 0.17 * (noise - smoothed);
      if (i < localStart) continue;
      const t = i / sampleRate,
        phase = tau * cue.pitch * t;
      const attack = Math.min(1, t / 0.0025),
        tail = Math.min(1, (length - i) / (0.008 * sampleRate));
      let s;
      if (cue.kind === 'air') s = smoothed * Math.sin((Math.PI * i) / length) * 1.6;
      else if (cue.kind === 'roller') {
        // A damped, low contact as a soft tube compresses against its track.
        s = Math.exp(-t * 48) * (0.79 * Math.sin(phase) + 0.21 * smoothed);
      } else if (cue.kind === 'soft-tap') {
        s = Math.exp(-t * 73) * (0.41 * Math.sin(phase) + 0.33 * smoothed);
      } else if (cue.kind === 'motor')
        s =
          (0.45 * Math.sin(phase + 0.31 * Math.sin(phase * 2.1)) +
            0.19 * Math.sin(phase * 3) +
            smoothed * 0.48) *
          Math.sin((Math.PI * i) / length) ** 1.35;
      else if (cue.kind === 'ring') s = Math.exp(-t * 21) * (Math.sin(phase) + 0.21 * Math.sin(phase * 2.02));
      else if (cue.kind === 'latch')
        s =
          Math.exp(-t * 58) * (0.56 * Math.sin(phase) + 0.43 * noise) +
          0.32 * Math.exp(-t * 41) * Math.sin(phase * 0.55);
      else s = Math.exp(-t * 62) * (0.72 * Math.sin(phase) + 0.2 * Math.sin(phase * 2.63) + 0.23 * noise);
      pcm[origin + i - firstFrame] += s * cue.gain * attack * tail;
    }
  }
  return pcm;
}

/** Render the original score; the optional side signal carries stereo width around the mono center. */
export function renderMusicBed(plan, sampleRate, start, frames, side) {
  if (plan.visualTreatment === 'model-training') {
    if (soundtrackFor(plan)?.syncedToPicture) return null;
    return selectSound(plan).score ? renderTrainingScore(plan, sampleRate, start, frames, side) : null;
  }
  if (plan.visualTreatment === 'gpu-cooling') {
    return selectSound(plan).score ? renderCoolingScore(plan, sampleRate, start, frames, side) : null;
  }
  const evidence = plan.formatMapping?.audioEvidence;
  const measuredMusic = evidence?.status === 'analyzed' && evidence.events?.some(isMusic);
  if (plan.soundPreference && !selectSound(plan).score) return null;
  if (plan.soundPreference !== 'score') {
    if (!measuredMusic && plan.audioMode !== 'score') return null;
    if (['silent', 'no_track'].includes(evidence?.status)) return null;
  }
  if (machineTreatment(plan)) return renderCutawayScore(plan, sampleRate, start, frames, side);
  return originalInstrumental(plan, sampleRate, start, frames, side);
}
