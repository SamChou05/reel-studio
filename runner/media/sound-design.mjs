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
  if (requested === 'on') mode = 'narration';
  if (requested === 'off' && mode === 'narration') mode = effects ? 'effects' : 'score';
  return {
    mode,
    score:
      mode !== 'quiet' && mode !== 'effects' && !silent && (music || !(effects && mode === 'narration')),
    musicOnly: music && !effects && !speech,
    effects,
    events
  };
}
export function designSound(plan) {
  const { mode, score, musicOnly, effects, events } = selectSound(plan);
  if (mode === 'quiet' || musicOnly) return { mode, score, cues: [] };
  const cues = [];
  const total = plan.scenes.reduce((sum, s) => sum + s.duration, 0);
  function add(at, kind, length, gain, pitch) {
    if (at < 0 || at >= total || !Number.isFinite(at)) return;
    cues.push({
      at,
      kind,
      length: Math.min(length, total - at),
      gain,
      pitch,
      seed: 1 + (cues.length + 1) * 8191
    });
  }
  const gpu = plan.diagram === 'gpu-parallel-lanes',
    cpu = plan.diagram === 'cpu-instruction';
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
      else if (cue.kind === 'motor')
        s =
          (0.45 * Math.sin(phase + 0.31 * Math.sin(phase * 2.1)) +
            0.19 * Math.sin(phase * 3) +
            smoothed * 0.48) *
          Math.sin((Math.PI * i) / length) ** 1.35;
      else if (cue.kind === 'ring')
        s = Math.exp(-t * 21) * (Math.sin(phase) + 0.21 * Math.sin(phase * 2.02));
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

/** Generate an original instrumental bed using measured rhythm and dynamics only. */
export function renderMusicBed(plan, sampleRate, start, frames) {
  const evidence = plan.formatMapping?.audioEvidence;
  if (evidence?.status !== 'analyzed' || !evidence.events?.some((e) => isMusic(e))) return null;
  const total = plan.scenes.reduce((n, s) => n + s.duration, 0);
  const scale = total / (plan.formatMapping.sourceDuration || evidence.duration || total);
  const profile = evidence.musicProfile || {};
  const reliable =
    profile.pulseConfidence >= 0.72 &&
    Number.isFinite(profile.tempoBpm) &&
    profile.tempoBpm >= 35 &&
    profile.tempoBpm <= 260;
  const onsets = (evidence.onsets || [])
    .filter((t) => Number.isFinite(t) && t >= 0)
    .map((t) => t * scale)
    .sort((a, b) => a - b);
  let beats = onsets;
  if (reliable) {
    const period = (60 * scale) / profile.tempoBpm;
    // Pick the phase most supported by the measured attacks without reproducing a musical phrase.
    const candidates = onsets.slice(0, 16);
    let first = 0,
      best = -1;
    for (const t of candidates) {
      const offset = t % period;
      const agreement = onsets.reduce((n, v) => {
        const phase = (v - offset) / period;
        return n + Math.max(0, 1 - Math.abs(phase - Math.round(phase)) / 0.18);
      }, 0);
      if (agreement > best) {
        best = agreement;
        first = offset;
      }
    }
    beats = [];
    for (let at = first; at < total; at += period) beats.push(at);
  }
  const levels = (profile.levelCurve || [])
    .filter((k) => Number.isFinite(k.at) && Number.isFinite(k.levelDb))
    .map((k) => ({ at: k.at * scale, db: k.levelDb }))
    .sort((a, b) => a.at - b.at);
  const sorted = levels.map((k) => k.db).sort((a, b) => a - b),
    referenceDb = sorted[Math.floor(sorted.length * 0.8)] ?? 0;
  const bright = Number.isFinite(profile.brightnessHz)
    ? range((profile.brightnessHz - 350) / 2600, 0.08, 1)
    : 0.45;
  const tonal = Number.isFinite(profile.toneShare) ? range(profile.toneShare, 0, 1) : 0.6;
  const gpu = plan.diagram === 'gpu-parallel-lanes';
  const notes = gpu ? [0, 7, 3, 12, 5, 10, 7, 3] : [0, 3, 7, 5, 10, 3, 7, -2];
  const chord = [0, -5, -2, -7],
    fundamental = gpu ? 174.61 : 146.83;
  const pcm = new Float32Array(frames);
  let beat = -1,
    level = 0;
  for (let i = 0; i < frames; i++) {
    const t = start + i / sampleRate;
    while (beat + 1 < beats.length && beats[beat + 1] <= t) beat++;
    while (level + 1 < levels.length && levels[level + 1].at <= t) level++;
    let amplitude = 1;
    if (levels.length) {
      const a = levels[level],
        b = levels[level + 1] || a;
      const part = range((t - a.at) / (b.at - a.at || 1), 0, 1);
      amplitude = 10 ** (range(a.db + (b.db - a.db) * part - referenceDb, -22, 2) / 20);
    }
    const chordIndex = reliable ? Math.floor(Math.max(0, beat) / 8) : Math.floor(t / (5.25 * scale));
    const base = fundamental * 2 ** (chord[chordIndex % chord.length] / 12);
    const pad =
      (Math.sin(tau * base * 0.5 * t) + 0.48 * Math.sin(tau * base * 0.75 * t)) * (0.047 + 0.035 * tonal);
    let pluck = 0,
      kick = 0;
    if (beat >= 0) {
      const dt = t - beats[beat],
        f = base * 2 ** (notes[beat % notes.length] / 12);
      const env = Math.min(1, dt / 0.008) * Math.exp(-dt * (3.4 + 2.4 * bright));
      pluck = env * (Math.sin(tau * f * t) + (0.12 + 0.31 * bright) * Math.sin(tau * f * 2 * t)) * 0.14;
      if ((beat % 4 === 0 || !reliable) && dt < 0.24)
        kick =
          0.1 *
          Math.min(1, dt / 0.003) *
          Math.exp(-dt * 18) *
          Math.sin(tau * (44 * dt + 0.24 * (1 - Math.exp(-dt * 36))));
    }
    pcm[i] = amplitude * (pad + pluck + kick);
  }
  return pcm;
}
