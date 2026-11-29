import { trainingTimeline } from './model-training-timeline.mjs';
import { createCueSheet } from './editor-cues.mjs';

// Composer's spotting list for the approved 675-frame print, in zero-based video frames.
// Some musical contacts are picture details between the animation's named state changes.
export const scoredDuration = 28.12;
const spots = [
  [6, 'launch', 'Launch the star'], [34, 'miss', 'Miss the basket'], [39, 'rail', 'Hit the rail'],
  [100, 'label', 'Reveal the landing spot'], [154, 'predict', 'Play the model’s prediction'],
  [191, 'compare', 'Compare guess and landing'], [266, 'bias', 'Lead in to the start dial'],
  [278, 'bias-settle', 'First dial settles'], [291, 'gain', 'Lead in to the speed dial'],
  [303, 'gain-settle', 'Second dial settles'], [354, 'closer', 'Reveal the closer guess'],
  [393, 'first-training-pass', 'Check the first training pass'], [569, 'last-training-pass', 'Check the final training pass'],
  [572, 'test', 'Lock the weights'], [605, 'rest', 'Hold for the catch'], [615, 'catch', 'Catch the star'],
  [663, 'reload', 'Reload for the next launch'],
];
const master = trainingTimeline({ duration: scoredDuration });

export function trainingScoreAnchors(plan) {
  const timeline = trainingTimeline(plan);
  const targetCues = plan.editorCues && plan.scenes?.length ? createCueSheet(plan).cues : timeline.cues;
  const key = (cue) => cue.event + ':' + cue.index;
  const byEvent = new Map(targetCues.map((cue) => [key(cue), cue.frame]));
  const pairs = [{ source: 0, target: 0 }];
  for (const cue of master.cues) {
    const frame = byEvent.get(key(cue));
    if (Number.isInteger(frame) && frame >= pairs.at(-1).target && cue.frame > pairs.at(-1).source) {
      pairs.push({ source: cue.frame, target: frame });
    }
  }
  pairs.push({ source: scoredDuration * master.fps, target: timeline.duration * timeline.fps });
  const between = (source) => {
    const i = pairs.findIndex((p) => p.source >= source);
    const a = pairs[i - 1], b = pairs[i];
    return b.source === source ? b.target : Math.round(a.target + (source - a.source) / (b.source - a.source) * (b.target - a.target));
  };
  const details = spots.filter(([frame]) => !pairs.some((p) => p.source === frame))
    .map(([source]) => ({ source, target: between(source) }));
  return [...pairs, ...details].sort((a, b) => a.source - b.source);
}

export function scoredTrainingMarks(plan) {
  if (plan?.visualTreatment !== 'model-training' || plan.trainingSoundtrack !== 'action-score-v1') return [];
  const targets = new Map(trainingScoreAnchors(plan).map((p) => [p.source, p.target]));
  return spots.map(([source, event, label]) => {
    const frame = targets.get(source);
    return { frame, at: frame / master.fps, event, index: 0, label };
  });
}
