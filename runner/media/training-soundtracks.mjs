export const defaultTrainingSoundtrack = 'arcade-action-v1';

export const trainingSoundtracks = {
  'arcade-action-v1': { label: 'Arcade action', asset: 'model-training-bed-v1.wav' },
  'arcade-groove-v1': { label: 'Arcade groove', asset: 'model-training-groove-v1.wav' },
  original: { label: 'Original synthesized score' },
  off: { label: 'No music' },
  'speech-only': { label: 'Speech only' },
};

export function soundtrackFor(plan) {
  if (plan?.visualTreatment !== 'model-training' || !Object.hasOwn(trainingSoundtracks, plan.trainingSoundtrack)) return null;
  return trainingSoundtracks[plan.trainingSoundtrack];
}
