import { createCueSheet, cuePose, VIDEO_FPS, usesPacing, chipChoreography, musicalStep, proceduralPump, prepareGpuSequence } from './editor-cues.mjs';

const clamp = (n) => Math.max(0, Math.min(1, n));

// Take absolute source frames so trimming, editing a title, or seeking directly into a shot
// always gives the very same sprite pose as playing through the full original timeline.
export function createPixelMotion(plan) {
  plan = prepareGpuSequence(plan);
  const track = plan.gpuSequence?.track;
  const sheet = createCueSheet(plan);
  return (sceneIndex, sourceTime) => {
    const scene = sheet.scenes[sceneIndex];
    const frame = Math.round(sourceTime * VIDEO_FPS);
    const tracking = track && sceneIndex >= track.first && sceneIndex < track.end;
    const cues = tracking ? sheet.cues.filter(c => c.sceneIndex >= track.first && c.sceneIndex < track.end) : scene?.cues || [];
    const end = Math.max(1, sheet.scenes.at(-1)?.endFrame || 1);
    const pace = plan.motionArc === 'accelerating' ? clamp(frame / end) : 0.4;
    function named(events, item) {
      const names = Array.isArray(events) ? events : [events];
      const group = cues.filter((c) => names.includes(c.event));
      return item === undefined ? group : group.filter((c) => c.index === item);
    }
    function latest(events, item) {
      return named(events, item)
        .filter((c) => c.frame <= frame)
        .at(-1);
    }
    function travel(events, item, slow = 21, fast = 7) {
      const cue = latest(events, item);
      if (!cue) return 0;
      const length = Math.max(3, Math.round(slow + (fast - slow) * pace));
      // One grid step on the contact frame, followed by a fast departure and a readable hold.
      const v = clamp((frame - cue.frame + 1) / length);
      return 1 - (1 - v) ** 2;
    }
    function flash(events, item, length = 5) {
      const cue = latest(events, item);
      return cue ? clamp(1 - (frame - cue.frame) / length) : 0;
    }
    function anticipation(events) {
      return Math.max(
        0,
        ...named(events)
          .filter((c) => frame < c.frame)
          .map((c) => cuePose(c, frame).anticipation)
      );
    }
    return { frame, cues, pace, named, latest, travel, flash, anticipation, trackEndFrame: tracking ? Math.round(track.finish * VIDEO_FPS) : null };
  };
}

// Preserve the shot and its original bounds. Change the movement clock and the frame of emphasis.
// Specialist chip sprites already read their authored cues directly.
export function createPictureTiming(plan) {
  if (!usesPacing(plan) || chipChoreography(plan)) return null;
  const sheet = createCueSheet(plan);
  const clock = sheet.clock;
  const secondsPerStep = 15 / ((clock.startBpm + clock.endBpm) / 2);
  const pump = proceduralPump(plan);
  let elapsed = 0;
  const intervals = plan.scenes.map(scene => {
    const start = elapsed;
    elapsed += scene.duration;
    return {start, startStep: musicalStep(clock, start * VIDEO_FPS), endStep: musicalStep(clock, elapsed * VIDEO_FPS)};
  });
  return (index, local) => {
    const interval = intervals[index];
    const frame = (interval.start + local) * VIDEO_FPS;
    const step = musicalStep(clock, frame);
    const cue = sheet.scenes[index].cues.find(c => c.event === 'shot-emphasis');
    const age = cue ? Math.round(frame) - cue.frame : -1;
    const accent = age >= 0 && age < 6 ? (1 - age / 6) ** 2 : 0;
    return {
      progress: clamp((step - interval.startStep) / (interval.endStep - interval.startStep || 1)),
      time: step * secondsPerStep,
      local: (step - interval.startStep) * secondsPerStep,
      accent,
      // pumpPoints starts at 1.44π and turns 0.66 radians per simulation second.
      // Put one of its three rollers exactly at 1.5π on each half bar.
      pumpTime: pump ? (Math.PI * 0.06 + step * (2 * Math.PI / 3) / 8) / 0.66 : null
    };
  };
}

export function emphasizePicture(context, accent, centerX, centerY) {
  if (!accent) return;
  const scale = 1 + accent * 0.024;
  context.translate(centerX, centerY);
  context.scale(scale, scale);
  context.translate(-centerX, -centerY);
}
