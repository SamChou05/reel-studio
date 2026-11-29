import { coolingTimeline } from './gpu-cooling-timeline.mjs';
import { trainingTimeline } from './model-training-timeline.mjs';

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

// Preserve the reference shot lengths. Across adjacent shots in the middle of a full GPU
// explainer, follow the same packet rather than restarting a one-lane illustration on each cut.
export function prepareGpuSequence(plan) {
  if (['gpu-cooling', 'model-training'].includes(plan?.visualTreatment)) return plan;
  if (plan?.gpuSequence || plan?.diagram !== 'gpu-parallel-lanes' || (plan.visualMode !== 'pixel-score' && plan.visualTreatment !== 'machine-cutaway') ||
      plan.motionArc !== 'accelerating' || plan.scenes?.length < 5 || !plan.scenes?.every(s => s.presentation)) return plan;
  const edges = [0];
  for (const s of plan.scenes) edges.push(edges.at(-1) + s.duration);
  const duration = edges.at(-1);
  if (duration < 12) return plan;
  const nearest = fraction => edges.reduce((best, t, i) =>
    Math.abs(t - fraction * duration) < Math.abs(edges[best] - fraction * duration) ? i : best, 0);
  const first = Math.max(1, nearest(0.28));
  const end = Math.min(plan.scenes.length - 2, Math.max(first + 1, nearest(0.57)));
  if (end <= first) return plan;
  const views = plan.scenes.map(s => s.presentation.view);
  const needsTrack = end !== first + 1 || views[first] !== 'dispatch';
  const payoff = views.lastIndexOf('payoff');
  const combined = payoff > end && !views.slice(end, payoff).includes('outputs');
  if (!needsTrack && !combined) return plan;
  const track = {first, end, start: edges[first], finish: edges[end]};
  const scenes = plan.scenes.map((scene, i) => {
    let view = views[i];
    if (i >= first && i < end) view = 'dispatch';
    if (i === end && view !== 'outputs' && view !== 'payoff') view = 'lanes';
    if (combined && i === payoff - 1) view = 'lanes';
    const following = i >= first && i < end;
    if (!following && view === views[i]) return scene;
    return {...scene, presentation:{...scene.presentation, view,
      ...(following ? {readouts: [], overlay: 'none', labels: 'none', reveal: 'cut', backdrop: 'plain'} : {})}};
  });
  return {...plan, scenes, gpuSequence: {track, combinedPayoff: combined ? payoff : null}};
}

export function usesPacing(plan) {
  return plan.motionArc === 'steady' || plan.motionArc === 'accelerating';
}

export function chipChoreography(plan) {
  return (plan.visualMode === 'pixel-score' || (plan.visualTreatment === 'machine-cutaway' && plan.diagram === 'gpu-parallel-lanes')) && ['gpu-parallel-lanes', 'cpu-instruction'].includes(plan.diagram)
    && plan.scenes.some(s => actions(s.presentation?.view, 0, 2, s.duration).length);
}

// A generated illustration has no guaranteed roller geometry. Only the procedural diagram
// can promise a physical pinch at a specific angle; elsewhere the shared accent is a camera pose.
export function proceduralPump(plan) {
  return plan.diagram === 'peristaltic-pump' && (!plan.artDirection || plan.visualMode === 'pixel-score');
}

// Interpolate the quantized grid, so an event exactly on a video frame has an exact musical phase.
export function musicalStep(clock, frame) {
  const grid = clock.stepFrames;
  let low = 0, high = grid.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (grid[mid] <= frame) low = mid;
    else high = mid;
  }
  return low + Math.max(0, Math.min(1, (frame - grid[low]) / (grid[high] - grid[low] || 1)));
}

const labels = {
  'roller-pinch': 'Roller pinches the tube',
  'shot-emphasis': 'Accent the shot',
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
  plan = prepareGpuSequence(plan);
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
    plan.scenes.map((s) => [s.duration, s.presentation?.view || '']),
    ...(usesPacing(plan) && !chipChoreography(plan) ? ['paced-picture', proceduralPump(plan)] : []),
    ...(plan.gpuSequence ? ['continuous-gpu-track', plan.gpuSequence] : []),
    ...(['machine-cutaway', 'gpu-cooling', 'model-training'].includes(plan.visualTreatment) ? [plan.visualTreatment] : [])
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
  if (plan.visualTreatment === 'gpu-cooling' || plan.visualTreatment === 'model-training') {
    const timeline = plan.visualTreatment === 'model-training' ? trainingTimeline(plan) : coolingTimeline(plan);
    let start = 0;
    const scenes = plan.scenes.map((scene, index) => {
      const startFrame = Math.ceil(start * VIDEO_FPS - 1e-7);
      start += scene.duration;
      const endFrame = Math.ceil(start * VIDEO_FPS - 1e-7);
      const cues = timeline.cues.filter(c => c.frame >= startFrame && c.frame < endFrame)
        .map(c => ({ ...c, sceneIndex: index }));
      return { index, startFrame, endFrame, cues };
    });
    return { version: VERSION, signature, fps: VIDEO_FPS, duration, scenes, cues: scenes.flatMap(s => s.cues), clock };
  }
  const mapped = chipChoreography(plan);
  const paced = !mapped && usesPacing(plan);
  const pump = paced && proceduralPump(plan);
  const views = plan.scenes.map(s => s.presentation?.view);
  const hasCutawayStory = views.includes('cutaway') && views.some(v => ['dispatch','memory'].includes(v)) &&
    views.some(v => ['lanes','one-lane'].includes(v)) && views.includes('payoff');
  const machine = !hasCutawayStory && plan.diagram === 'gpu-parallel-lanes' && plan.visualTreatment === 'machine-cutaway';
  const cutawayEvents = machine ? [
    ['hook',0.025],['cooler-unlatch',0.13],['cooler-lift',0.2],
    ['packet-launch',0.30],['packet-launch',0.39],['packet-launch',0.48],['packet-launch',0.56],
    ['lane-ignite',0.64],['compute',0.73],['output-write',0.82],['output-write',0.855],
    ['output-write',0.88],['output-write',0.9],['pixel-reveal',0.945]
  ] : [];
  const counts = {};
  let previousTick = -1;
  const machineCues = cutawayEvents.map(([event,position]) => {
    const target = duration * position * VIDEO_FPS;
    const tick = clock.stepFrames.reduce((best, f, i) => i > previousTick && f < duration * VIDEO_FPS &&
      (best < 0 || Math.abs(f - target) < Math.abs(clock.stepFrames[best] - target)) ? i : best, -1);
    if (tick < 0) return null;
    previousTick = tick;
    const index = counts[event] || 0;
    counts[event] = index + 1;
    const frame = clock.stepFrames[tick];
    return {event,index,tick,frame,at:frame/VIDEO_FPS,label:labels[event]};
  }).filter(Boolean);
  const scenes = [],
    cues = [];
  let start = 0;
  for (const [i, scene] of plan.scenes.entries()) {
    const end = start + scene.duration;
    const startFrame = Math.ceil(start * VIDEO_FPS - 1e-7),
      endFrame = Math.ceil(end * VIDEO_FPS - 1e-7);
    const row = { index: i, startFrame, endFrame, cues: [] };
    let recipe = mapped ? actions(scene.presentation?.view, i, plan.scenes.length, scene.duration)
      : paced && !pump ? [{event: 'shot-emphasis', position: 0.36, index: 0}] : [];
    if (machine) {
      recipe = [];
      for (const event of machineCues.filter(c => c.frame >= startFrame && c.frame < endFrame)) {
        const cue = {...event, sceneIndex:i, anticipationFrame:Math.max(startFrame,event.frame-3)};
        row.cues.push(cue); cues.push(cue);
      }
    }
    const track = plan.gpuSequence?.track;
    if (!machine && track && i >= track.first && i < track.end) {
      // Select all four contacts on the full transport before assigning them to a shot.
      // They retain the same packet and index after a model-authored shot boundary.
      const positions = [0.04, 0.34, 0.59, 0.82];
      const contacts = positions.map((fraction, index) => {
        const target = (track.start + fraction * (track.finish - track.start)) * VIDEO_FPS;
        const tick = clock.stepFrames.reduce((best, f, tick) =>
          tick % 2 === 0 && f >= track.start * VIDEO_FPS && f < track.finish * VIDEO_FPS &&
          (best < 0 || Math.abs(f - target) < Math.abs(clock.stepFrames[best] - target)) ? tick : best, -1);
        return {index, tick, frame: clock.stepFrames[tick]};
      });
      recipe = [];
      for (const {index, tick, frame} of contacts) {
        if (frame < startFrame || frame >= endFrame || tick < 0) continue;
        const cue = {sceneIndex:i, event:'packet-launch', index, tick, frame, at:frame/VIDEO_FPS,
          label: ['Launch the input', 'Pass the input gate', 'Reach the compute unit', 'Reveal the parallel lanes'][index],
          anticipationFrame:Math.max(startFrame, frame-3)};
        row.cues.push(cue); cues.push(cue);
      }
    }
    if (!machine && i === plan.gpuSequence?.combinedPayoff) {
      recipe = [0.05, 0.16, 0.25, 0.34].map((position,index) => ({event:'output-write', index, position}));
      recipe.push({event:'pixel-reveal', index:0, position:0.63});
    }
    if (!machine && track && i === track.end && scene.presentation.view === 'lanes') {
      recipe = [{ event: 'compute', index: 0, position: 0.19 }];
    }
    if (pump) {
      // Three equally spaced rollers. Every half bar a roller reaches the crown of the track.
      for (let tick = 0; tick < clock.stepFrames.length; tick += 8) {
        const frame = clock.stepFrames[tick];
        if (frame < startFrame || frame >= endFrame) continue;
        const event = 'roller-pinch';
        const cue = { sceneIndex: i, event, index: tick / 8, frame, at: frame / VIDEO_FPS,
          label: labels[event], tick, anticipationFrame: Math.max(startFrame, frame - 2) };
        row.cues.push(cue); cues.push(cue);
      }
    }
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
