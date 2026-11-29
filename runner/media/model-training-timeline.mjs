// Positions are fractions of the playable lane. The launcher has a fixed origin and
// flight time. Only sideways speed varies, so its landing is a linear function.
const fps = 24;
const originalDuration = 28.125;
const speeds = [0.8, 0.12, 0.68, 0.25, 0.91, 0.15, 0.74, 0.3, 0.86, 0.19, 0.69, 0.33, 0.94, 0.08];
const testSpeed = 0.57;
const learningRate = 0.5;
const predict = (weights, speed) => weights.bias + weights.gain * speed;
const landing = (speed) => 0.22 + 0.66 * speed;
const shotList = [
  ['hook', 0, 'CAN AI CATCH A STAR?', 'Model training, one miss at a time'],
  ['example', 2.85, 'WHAT’S AN EXAMPLE?', 'The speed and the real landing spot'],
  ['predict', 5.35, 'FIRST, MAKE A GUESS', 'The model turns speed into a landing spot'],
  ['compare', 7.95, 'HOW FAR OFF?', 'A bigger miss gives a bigger loss'],
  ['adjust', 10.4, 'ITS GUESS WAS SHORT', 'Turn up the weights to aim farther'],
  ['retry', 13.55, 'SAME LAUNCH. CLOSER.', 'New weights. Smaller miss.'],
  ['train', 15.85, 'GUESS. CHECK. ADJUST.', 'Each new example is one training step'],
  ['test', 23.85, 'A SPEED IT NEVER SAW', 'Lock the weights. Make one prediction.'],
  ['catch', 25.65, 'CAUGHT IT!', 'The learned rule worked on a new launch'],
  ['loop', 27.25, 'ANOTHER STAR?', 'How does the rover know where to go?'],
];
const authoredCues = [
  ['launch', 0.25, 'Release the star'],
  ['predict', 0.62, 'Rover commits to its guess'],
  ['miss', 1.42, 'The first star misses'],
  ['example', 2.85, 'Read the example'],
  ['label', 4.15, 'Record the actual landing'],
  ['model', 5.35, 'Look inside the model'],
  ['predict', 6.42, 'Make a prediction'],
  ['compare', 7.95, 'Compare guess and answer'],
  ['gap', 8.68, 'Measure the miss'],
  ['adjust', 10.4, 'Start the weight update'],
  ['bias', 11.1, 'Turn the starting-position dial'],
  ['gain', 12.14, 'Turn the speed multiplier'],
  ['retry', 13.55, 'Replay the same launch'],
  ['closer', 14.75, 'The updated guess lands closer'],
  ['test', 23.85, 'Freeze the weights for a new speed'],
  ['aim', 24.38, 'Move to the predicted landing'],
  ['rest', 25.22, 'Hold before the catch'],
  ['catch', 25.65, 'Catch the unseen star'],
  ['win', 26.23, 'The new prediction worked'],
  ['loop', 27.25, 'Return to the launch'],
];
const cycleStart = 15.85;
const cycleEnd = 23.85;

function trainingData() {
  // The first miss spans exactly 40% of the track, including at the whole
  // percent precision shown to viewers. Its squared loss is exactly 0.16.
  let weights = { bias: 0.3, gain: 0.06 };
  function observe(speed, iteration, learn) {
    const before = weights;
    const guess = predict(before, speed);
    const actual = landing(speed);
    const error = guess - actual;
    // One gradient step on half squared error. The displayed squared loss has
    // the same minimizer; its factor of two is absorbed into the learning rate.
    if (learn)
      weights = {
        bias: before.bias - learningRate * error,
        gain: before.gain - learningRate * error * speed,
      };
    return {
      iteration,
      speed,
      actual,
      guess,
      error,
      loss: error ** 2,
      before,
      after: weights,
      nextGuess: predict(weights, speed),
    };
  }
  const examples = speeds.map((speed, i) => observe(speed, i + 1, true));
  return { examples, test: observe(testSpeed, speeds.length, false) };
}

// All cuts, dial stops, score accents and iteration changes share the same
// 24 fps clock, even on a trimmed export or a reference with a different length.
export function trainingTimeline(plan = {}) {
  const duration =
    plan.scenes?.reduce((n, scene) => n + scene.duration, 0) || plan.duration || originalDuration;
  if (!(duration > 0) || !Number.isFinite(duration)) throw new RangeError('Invalid training film duration.');
  const frameCount = Math.ceil(duration * fps - 1e-7);
  const frameAt = (time) => Math.min(frameCount - 1, Math.round((time * duration * fps) / originalDuration));
  const shots = shotList.map(([id, t, headline, detail], i) => {
    const startFrame = frameAt(t);
    const endFrame = i + 1 < shotList.length ? frameAt(shotList[i + 1][1]) : frameCount;
    return {
      id,
      headline,
      detail,
      startFrame,
      endFrame,
      start: startFrame / fps,
      end: Math.min(duration, endFrame / fps),
    };
  });
  const cues = [];
  function add(event, time, label, index = 0) {
    const frame = frameAt(time);
    cues.push({ event, at: frame / fps, frame, label, index });
    return frame;
  }
  const occurrences = new Map();
  for (const [id, time, label] of authoredCues) {
    const index = occurrences.get(id) || 0;
    add(id, time, label, index);
    occurrences.set(id, index + 1);
  }
  const { examples, test } = trainingData();
  const count = examples.length - 1;
  const lengths = Array.from({ length: count }, (_, i) => 0.88 ** i);
  const scale = (cycleEnd - cycleStart) / lengths.reduce((sum, n) => sum + n, 0);
  let cursor = cycleStart;
  const cycles = lengths.map((length, i) => {
    const period = length * scale;
    const iteration = i + 2;
    const startFrame = add('iterate-predict', cursor, 'Step ' + iteration + ' · predict', i);
    const compareFrame = add(
      'iterate-compare',
      cursor + period * 0.43,
      'Step ' + iteration + ' · compare',
      i
    );
    const updateFrame = add('iterate-update', cursor + period * 0.72, 'Step ' + iteration + ' · adjust', i);
    cursor += period;
    return { iteration, startFrame, compareFrame, updateFrame, endFrame: frameAt(cursor) };
  });
  cues.sort((a, b) => a.frame - b.frame);
  return { fps, duration, cues, shots, cycles, examples, test };
}

export function trainingShotAt(timeline, time) {
  const frame = Math.min(Math.ceil(timeline.duration * fps) - 1, Math.max(0, Math.floor(time * fps + 1e-7)));
  const shot = timeline.shots.find((s) => frame < s.endFrame) || timeline.shots.at(-1);
  const progressBetween = (start, end) =>
    Math.min(1, Math.max(0, (frame - start) / Math.max(1, end - start)));
  const progress = progressBetween(shot.startFrame, shot.endFrame);
  let phase,
    example = timeline.examples[0],
    phaseProgress = progress;
  if (shot.id === 'train') {
    const cycle = timeline.cycles.find((c) => frame < c.endFrame) || timeline.cycles.at(-1);
    example = timeline.examples[cycle.iteration - 1];
    if (frame < cycle.compareFrame) {
      phase = 'predict';
      phaseProgress = progressBetween(cycle.startFrame, cycle.compareFrame);
    } else if (frame < cycle.updateFrame) {
      phase = 'compare';
      phaseProgress = progressBetween(cycle.compareFrame, cycle.updateFrame);
    } else {
      phase = 'update';
      phaseProgress = progressBetween(cycle.updateFrame, cycle.endFrame);
    }
  } else if (['test', 'catch', 'loop'].includes(shot.id)) {
    example = timeline.test;
    phase = shot.id === 'test' ? 'test' : 'catch';
  } else {
    const phases = {
      hook: 'predict',
      example: 'compare',
      predict: 'predict',
      compare: 'compare',
      adjust: 'update',
      retry: 'predict',
    };
    phase = phases[shot.id];
  }
  return { shot, progress, example, phase, phaseProgress, iteration: example.iteration };
}
