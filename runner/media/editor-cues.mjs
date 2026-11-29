// Picture and score share the same full-length transport, including when an export is trimmed.
export const VIDEO_FPS = 24;
const VERSION = 1;

function transport(duration, base, steady) {
  const startBpm = Math.round(base * (steady ? 1 : 0.76));
  const endBpm = Math.round(base * (steady ? 1 : 1.26));
  const slope = (endBpm - startBpm) / Math.max(0.01, duration);
  const stepFrames = [];
  for (let tick = 0; ; tick++) {
    // Integrate the tempo in quarter beats, then invert to find this sixteenth's absolute time.
    const beats = tick / 4;
    const seconds = (120 * beats) / (startBpm + Math.sqrt(startBpm ** 2 + 120 * slope * beats));
    stepFrames.push(Math.round(seconds * VIDEO_FPS));
    if (seconds > duration + 4) break;
  }
  return { startBpm, endBpm, stepFrames };
}

function actions(view, i, n, duration) {
  // Fractional positions express editorial intent. The transport picks a playable subdivision.
  const series = (event, positions) => positions.map((position, index) => ({ event, position, index }));
  if (i === n - 1 && view === 'package') return series('resolve', [0.29]);
  if (view === 'package') return series('hook', [i === 0 ? 0.31 : 0.57]);
  if (view === 'cutaway') return [...series('cooler-unlatch', [0.22]), ...series('cooler-lift', [0.53])];
  if (view === 'dispatch') {
    const positions = duration >= 4 ? [0.12, 0.42, 0.62, 0.77] : [0.15, 0.48, 0.72, 0.86];
    return series('packet-launch', positions);
  }
  if (view === 'memory') return series('packet-launch', [0.14, 0.54, 0.76]);
  if (view === 'one-lane') return [...series('lane-ignite', [0.18]), ...series('compute', [0.65])];
  if (view === 'lanes') return series('lane-ignite', [0.12, 0.44, 0.64, 0.79]);
  if (view === 'outputs') return series('output-write', [0.12, 0.45, 0.65, 0.84]);
  if (view === 'payoff') return series('pixel-reveal', [0.38]);
  if (view === 'fetch') return series('fetch', duration > 4 ? [0.12, 0.42, 0.65, 0.83] : [0.19, 0.68]);
  if (view === 'decode') return series('decode', [0.2, 0.61, 0.81]);
  if (view === 'registers') return series('register-read', [0.15, 0.55, 0.79]);
  if (view === 'alu') return series('compute', [0.11, 0.47, 0.67, 0.84]);
  if (view === 'writeback') return series('writeback', [0.11, 0.47, 0.67, 0.84]);
  return [];
}

const labels = {
  hook: 'Spot the chip',
  'cooler-unlatch': 'Release the latch',
  'cooler-lift': 'Lift the cooler',
  'packet-launch': 'Launch packet',
  'lane-ignite': 'Light lane',
  compute: 'Calculate',
  'output-write': 'Write output',
  'pixel-reveal': 'Reveal the pixel',
  resolve: 'Return to the chip',
  fetch: 'Fetch instruction',
  decode: 'Decode instruction',
  'register-read': 'Read register',
  writeback: 'Write result',
  'result-reveal': 'Reveal the result'
};

export function createCueSheet(plan) {
  const source = plan.formatMapping?.audioEvidence?.musicProfile;
  const duration = plan.scenes.reduce((total, s) => total + s.duration, 0);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new RangeError('A cue sheet needs a positive, finite timeline.');
  }
  const sourceDuration = plan.formatMapping?.sourceDuration || duration;
  const cpu = plan.diagram === 'cpu-instruction';
  const measured = source?.pulseConfidence >= 0.72 && source.tempoBpm >= 35 && source.tempoBpm <= 260;
  const tempo = measured
    ? Math.max(72, Math.min(160, (source.tempoBpm * sourceDuration) / duration))
    : cpu
      ? 112
      : 120;
  const signature = JSON.stringify([
    VERSION,
    plan.diagram,
    plan.visualMode || '',
    plan.motionArc || '',
    tempo,
    plan.scenes.map((s) => [s.duration, s.presentation?.view || ''])
  ]);
  const stored = plan.editorCues;
  if (
    stored?.version === VERSION &&
    stored.signature === signature &&
    stored.duration === duration &&
    stored.fps === VIDEO_FPS &&
    stored.scenes?.length === plan.scenes.length &&
    Array.isArray(stored.cues) &&
    Array.isArray(stored.clock?.stepFrames)
  )
    return stored;
  const clock = transport(duration, tempo, plan.motionArc === 'steady');
  const mapped = (cpu || plan.diagram === 'gpu-parallel-lanes') && plan.visualMode === 'pixel-score';
  const scenes = [],
    cues = [];
  let start = 0;
  for (const [i, scene] of plan.scenes.entries()) {
    const end = start + scene.duration;
    const startFrame = Math.ceil(start * VIDEO_FPS - 1e-7),
      endFrame = Math.ceil(end * VIDEO_FPS - 1e-7);
    const row = { index: i, startFrame, endFrame, cues: [] };
    const recipe = mapped ? actions(scene.presentation?.view, i, plan.scenes.length, scene.duration) : [];
    const quantum = start < duration * 0.28 ? 4 : start < duration * 0.65 ? 2 : 1;
    let minimum = startFrame + (endFrame - startFrame > 8 ? 2 : 0);
    for (const [j, entry] of recipe.entries()) {
      const last = endFrame - (recipe.length - j);
      if (last < minimum) break;
      const target = startFrame + entry.position * (endFrame - startFrame);
      const candidates = clock.stepFrames
        .map((frame, tick) => ({ frame, tick }))
        .filter((s) => s.frame >= minimum && s.frame <= last);
      const pool = candidates.filter(
        (s) => s.tick % quantum === 0 && Math.abs(target - s.frame) <= Math.max(3, scene.duration * 1.3)
      );
      const selected = (pool.length ? pool : candidates).reduce(
        (best, s) => (!best || Math.abs(target - s.frame) < Math.abs(target - best.frame) ? s : best),
        null
      );
      const frame = selected?.frame ?? Math.min(last, Math.max(minimum, Math.round(target)));
      const event = cpu && entry.event === 'pixel-reveal' ? 'result-reveal' : entry.event;
      const cue = {
        sceneIndex: i,
        event,
        index: entry.index,
        frame,
        at: frame / VIDEO_FPS,
        label:
          labels[event] +
          (recipe.filter((r) => r.event === entry.event).length > 1 ? ' ' + (entry.index + 1) : ''),
        tick: selected?.tick ?? null,
        anticipationFrame: Math.max(minimum, frame - 3)
      };
      row.cues.push(cue);
      cues.push(cue);
      minimum = Math.min(last + 1, frame + (endFrame - startFrame >= recipe.length * 4 ? 3 : 1));
    }
    for (const [j, cue] of row.cues.entries()) {
      const next = row.cues[j + 1]?.anticipationFrame ?? endFrame;
      cue.holdUntilFrame = Math.max(cue.frame, Math.min(next - 1, cue.frame + 2));
      cue.settleFrame = Math.max(cue.holdUntilFrame, Math.min(next - 1, cue.frame + 7));
    }
    scenes.push(row);
    start = end;
  }
  return { version: VERSION, signature, fps: VIDEO_FPS, duration, scenes, cues, clock };
}

// Progress latches at the impact frame. Hit holds for a few frames and then decays.
// An outgoing mechanism can use progress for its new state, and hit for the contact pose.
export function cuePose(cue, frame) {
  if (!cue) return { anticipation: 0, hit: 0, progress: 0, held: false };
  const held = frame >= cue.frame && frame <= cue.holdUntilFrame;
  const anticipation =
    frame >= cue.anticipationFrame && frame < cue.frame
      ? (frame - cue.anticipationFrame + 1) / (cue.frame - cue.anticipationFrame + 1)
      : 0;
  const hit = held
    ? 1
    : frame > cue.holdUntilFrame
      ? Math.max(0, 1 - (frame - cue.holdUntilFrame) / Math.max(1, cue.settleFrame - cue.holdUntilFrame))
      : 0;
  return { anticipation, hit, progress: frame >= cue.frame ? 1 : 0, held };
}
