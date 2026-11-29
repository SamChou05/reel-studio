import { scoredTrainingMarks } from '../../runner/media/training-score-marks.mjs';
import { soundtrackFor } from '../../runner/media/training-soundtracks.mjs';

const scopes = new Set(['media', 'cover', 'metadata', 'brief', 'unavailable', 'link-preview']);
const number = (value, max = 86400) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max ? value : null;
const text = (value, limit = 360) =>
  typeof value === 'string'
    ? value
        .replace(/[\u0000-\u001f]+/g, ' ')
        .replace(
          /(?:file:\/\/|\/private\/var\/|\/private\/tmp\/|\/tmp\/|\/Users\/|data:image\/)[^\s]+/gi,
          '',
        )
        .trim()
        .slice(0, limit)
    : '';
function sample(array, limit) {
  if (!Array.isArray(array)) return [];
  if (array.length <= limit) return array;
  return Array.from(
    { length: limit },
    (_, i) => array[Math.round((i * (array.length - 1)) / (limit - 1))],
  );
}
function timed(items, duration, limit, convert) {
  return sample(items, limit)
    .filter((v) => v && typeof v === 'object')
    .map((item) => {
      const start = number(item.start ?? item.at),
        end = number(item.end);
      if (start == null || (duration != null && start > duration + 0.2) || (end != null && end < start))
        return null;
      return { start, end: end == null ? null : Math.min(end, duration ?? end), ...convert(item) };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
}
function musicProfile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const bounded = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
  return {
    tempoBpm: bounded(raw.tempoBpm, 35, 260),
    pulseConfidence: bounded(raw.pulseConfidence, 0, 1),
    rhythmRegularity:
      typeof raw.rhythmRegularity === 'string'
        ? text(raw.rhythmRegularity, 65)
        : bounded(raw.rhythmRegularity, 0, 1),
    dynamicRangeDb: bounded(raw.dynamicRangeDb, 0, 140),
    brightnessHz: bounded(raw.brightnessHz, 0, 16000),
    toneShare: bounded(raw.toneShare, 0, 1),
    levelCurve: sample(raw.levelCurve, 64)
      .filter((v) => v && number(v.at) != null && bounded(v.levelDb, -140, 0) != null)
      .map((v) => ({ at: v.at, levelDb: v.levelDb })),
  };
}
function audioEvidence(raw) {
  if (!raw || typeof raw !== 'object' || !text(raw.status, 48)) return null;
  const duration = number(raw.duration);
  return {
    status: text(raw.status, 48),
    description: text(raw.description, 650),
    musicProfile: musicProfile(raw.musicProfile),
    duration,
    onsets: sample(raw.onsets, 80)
      .map((v) => number(v))
      .filter((v) => v != null),
    measuredThrough: number(raw.measuredThrough),
    events: timed(raw.events, duration, 35, (e) => ({
      label: text(e.label, 100),
      confidence: number(e.confidence, 1),
    })),
    transcript: text(raw.transcript, 3500),
    segments: timed(raw.segments, duration, 45, (v) => ({ text: text(v.text, 230) })),
  };
}
function timelineEvidence(raw, duration) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    duration: duration ?? number(raw.duration),
    sampleCount: number(raw.sampleCount, 1000000),
    intervalSeconds: number(raw.intervalSeconds),
    coverageStart: number(raw.coverageStart),
    coverageEnd: number(raw.coverageEnd),
    boundaries: sample(raw.boundaries, 100)
      .map((v) => number(v))
      .filter((v) => v != null),
    samples: sample(raw.samples, 120)
      .filter((k) => k && number(k.at) != null)
      .map((k) => ({
        at: number(k.at),
        change: number(k.change, 10000),
        overlayChange: number(k.overlayChange, 10000),
        meanLuma: number(k.meanLuma, 255),
        meanColor: text(k.meanColor, 24),
      })),
    keyframes: sample(raw.keyframes, 90)
      .filter((k) => k && number(k.at) != null)
      .map((k) => ({
        at: number(k.at),
        change: number(k.change, 10000),
        overlayChange: number(k.overlayChange, 10000),
        meanLuma: number(k.meanLuma, 255),
        meanColor: Array.isArray(k.meanColor)
          ? k.meanColor.slice(0, 3).map((c) => number(c, 255))
          : text(k.meanColor, 24),
      })),
  };
}
export function sanitizeAnalysis(raw = {}) {
  if (!raw || typeof raw !== 'object') raw = {};
  const mode = scopes.has(raw.mode) ? raw.mode : raw.mode === 'frames' ? 'media' : 'unavailable';
  const b =
    mode === 'media' && raw.formatBlueprint && typeof raw.formatBlueprint === 'object'
      ? raw.formatBlueprint
      : null;
  const duration =
    mode === 'media'
      ? (number(raw.duration) ?? number(raw.evidence?.timeline?.duration) ?? number(b?.duration))
      : null;
  const timeline =
    mode === 'media' ? timelineEvidence(raw.evidence?.timeline ?? raw.timeline, duration) : null;
  const audio = mode === 'media' ? audioEvidence(raw.evidence?.audio ?? b?.audioEvidence) : null;
  const sampleCount =
    mode === 'media'
      ? (number(raw.sampledFrameCount, 1000000) ??
        timeline?.sampleCount ??
        number(b?.sampleCount, 1000000))
      : null;
  const beats = timed(b?.beats, duration, 36, (v) => ({
    role: text(v.role, 70),
    visual: text(v.visual, 600),
    overlay: text(v.overlay, 250),
    motion: text(v.motion, 350),
    transition: text(v.transition, 220),
  })).filter((v) => v.visual || v.overlay || v.motion);
  const formatBlueprint =
    b && beats.length
      ? {
          version: typeof b.version === 'number' ? number(b.version, 100) : text(b.version, 60),
          duration,
          sampleCount,
          style: text(b.style, 1000),
          palette: text(b.palette, 220),
          framing: text(b.framing, 360),
          timingPrecision: text(b.timingPrecision, 150),
          opening: text(b.opening, 750),
          storyPrinciple: text(b.storyPrinciple, 420),
          pacing: text(b.pacing, 750),
          audioStatus: text(b.audioStatus, 350),
          audioEvidence: audio,
          beats,
        }
      : null;
  return {
    mode,
    duration,
    sampledFrameCount: sampleCount,
    sourceAvailable:
      ['media', 'cover', 'metadata', 'link-preview'].includes(mode) && raw.sourceAvailable === true,
    usable: typeof raw.usable === 'boolean' ? raw.usable : mode !== 'unavailable',
    summary: text(raw.summary, 7000),
    keywords: sample(raw.keywords, 30)
      .map((k) => text(k, 80))
      .filter(Boolean),
    formatBlueprint,
    evidence: { timeline, audio },
  };
}
const scopeLabels = {
  media: 'Sampled video frames',
  cover: 'Cover image only',
  metadata: 'Post metadata only',
  'link-preview': 'Public preview only',
  brief: 'Written brief only',
  unavailable: 'No source footage available',
};
function audioLabel(status) {
  const key = String(status || '')
    .toLowerCase()
    .replace(/[- ]/g, '_');
  if (
    [
      'unavailable',
      'unknown',
      'not_inspected',
      'not_analyzed',
      'unexamined',
      'not_examined',
      'not_available',
    ].includes(key) ||
    !key
  )
    return 'Audio was not analyzed.';
  if (['absent', 'no_track', 'no_audio', 'no_audio_stream', 'no_audio_track'].includes(key))
    return 'No audio track was found.';
  if (['transcribed', 'speech_transcribed'].includes(key)) return 'Speech was transcribed.';
  if (['silent', 'silence'].includes(key)) return 'The measured audio was silent.';
  if (['examined', 'analyzed', 'analysed', 'measured', 'decoded'].includes(key))
    return 'Audio was analyzed.';
  return 'Audio status: ' + key.replace(/_/g, ' ') + '.';
}
export function publicInspection(raw) {
  if (!raw?.mode) return null;
  const analysis = sanitizeAnalysis(raw),
    b = analysis.formatBlueprint,
    audio = analysis.evidence.audio;
  const beats = sample(b?.beats, 8).map(({ start, end, role, visual, overlay, motion, transition }) => ({
    start,
    end,
    role,
    visual,
    overlay,
    motion,
    transition,
  }));
  return {
    mode: analysis.mode,
    scope: scopeLabels[analysis.mode],
    duration: analysis.duration,
    sampleCount: analysis.sampledFrameCount,
    summary: (analysis.mode === 'media'
      ? b?.style || analysis.summary
      : analysis.mode === 'cover' || analysis.mode === 'metadata' || analysis.mode === 'link-preview'
        ? analysis.summary
        : ''
    ).slice(0, 850),
    opening: b?.opening || '',
    palette: b?.palette || '',
    framing: b?.framing || '',
    storyPrinciple: b?.storyPrinciple || '',
    pacing: b?.pacing || '',
    audioStatus: audioLabel(audio?.status),
    audioDescription: audio?.description || '',
    audioMeasuredThrough: audio?.measuredThrough ?? null,
    audioEvents: sample(audio?.events, 3)
      .filter((e) => e.label)
      .map(({ start, end, label }) => ({ start, end, label })),
    timingPrecision: b?.timingPrecision || '',
    coverageStart: analysis.evidence.timeline?.coverageStart ?? null,
    coverageEnd: analysis.evidence.timeline?.coverageEnd ?? null,
    beats,
  };
}

export function publicFormatMapping(plan) {
  const raw = plan?.formatMapping;
  if (!Array.isArray(raw?.mappedBeats)) return null;
  const mapped = raw.mappedBeats.filter(
    (beat) =>
      beat &&
      number(beat.sourceStart) != null &&
      number(beat.sourceEnd) != null &&
      beat.sourceEnd > beat.sourceStart &&
      text(beat.adaptation, 300),
  );
  const mappedBeats = sample(mapped, 5).map((beat) => ({
    sourceStart: beat.sourceStart,
    sourceEnd: beat.sourceEnd,
    role: text(beat.role, 70),
    adaptation: text(beat.adaptation, 300),
  }));
  return mappedBeats.length ? { storyPrinciple: text(raw.storyPrinciple, 420), mappedBeats } : null;
}

export function playableCues(plan, trimStart = 0, trimEnd = 0) {
  const sheet = plan?.editorCues;
  const scored = soundtrackFor(plan)?.syncedToPicture;
  const duration = scored ? plan.scenes?.reduce((sum, scene) => sum + scene.duration, 0) : sheet?.duration;
  if (!Number.isFinite(duration) || duration <= 0) return [];
  if (!scored && (sheet?.fps !== 24 || !Array.isArray(sheet.cues))) return [];
  const cues = scored ? scoredTrainingMarks(plan) : sheet.cues;
  const end = duration - trimEnd;
  return cues
    .filter(
      (c) =>
        Number.isInteger(c?.frame) &&
        c.frame / 24 >= trimStart &&
        c.frame / 24 < end &&
        text(c.label, 80),
    )
    .slice(0, 64)
    .map((c) => ({ at: Number((c.frame / 24 - trimStart).toFixed(4)), label: text(c.label, 80) }));
}
