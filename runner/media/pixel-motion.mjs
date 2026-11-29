import { createCueSheet, cuePose, VIDEO_FPS } from './editor-cues.mjs';

const clamp = (n) => Math.max(0, Math.min(1, n));

// Take absolute source frames so trimming, editing a title, or seeking directly into a shot
// always gives the very same sprite pose as playing through the full original timeline.
export function createPixelMotion(plan) {
  const sheet = createCueSheet(plan);
  return (sceneIndex, sourceTime) => {
    const scene = sheet.scenes[sceneIndex];
    const frame = Math.round(sourceTime * VIDEO_FPS);
    const cues = scene?.cues || [];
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
    return { frame, cues, pace, named, latest, travel, flash, anticipation };
  };
}
