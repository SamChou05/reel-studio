import test from 'node:test';
import assert from 'node:assert/strict';
import { trainingTimeline, trainingShotAt } from './model-training-timeline.mjs';

test('training updates improve the labeled guess and the last prediction is made with frozen weights', () => {
  const { examples, test: heldOut } = trainingTimeline();
  const first = examples[0];
  const displayedPosition = (position) => Math.round(position * 100);
  // A beginner should get the same miss from subtracting the marks in the picture.
  for (const guess of [first.guess, first.nextGuess]) {
    assert.equal(
      displayedPosition(first.actual) - displayedPosition(guess),
      displayedPosition(first.actual - guess)
    );
  }
  for (const [index, ex] of examples.entries()) {
    if (index) assert.deepEqual(ex.before, examples[index - 1].after);
    assert.ok(Math.abs(ex.nextGuess - ex.actual) < Math.abs(ex.error));
    assert.equal(ex.guess, ex.before.bias + ex.before.gain * ex.speed);
    assert.equal(ex.loss, (ex.guess - ex.actual) ** 2);
  }
  assert.ok(examples.every(({ speed }) => speed !== heldOut.speed));
  assert.deepEqual(heldOut.before, examples.at(-1).after);
  assert.deepEqual(heldOut.before, heldOut.after);
  const prior = examples[0].before;
  assert.ok(Math.abs(prior.bias + prior.gain * heldOut.speed - heldOut.actual) > 0.2);
  assert.ok(Math.abs(heldOut.error) < 0.035);
});

test('the frame displayed as an iteration phase is the same one used for its sound and editor cue', () => {
  for (const duration of [22.42, 28.12, 28.125]) {
    const timeline = trainingTimeline({ scenes: [{ duration: duration / 2 }, { duration: duration / 2 }] });
    for (const cue of timeline.cues.filter((c) => c.event.startsWith('iterate-'))) {
      const state = trainingShotAt(timeline, cue.at);
      assert.equal(state.phase, cue.event.slice('iterate-'.length));
      assert.equal(state.iteration, cue.index + 2);
      assert.equal(state.phaseProgress, 0);
    }
    assert.equal(
      trainingShotAt(timeline, timeline.cues.find((c) => c.event === 'catch').at).shot.id,
      'catch'
    );
    const speeds = timeline.cycles.map((c) => c.endFrame - c.startFrame);
    assert.ok(speeds.at(-1) <= speeds[0] / 3);
    assert.equal(timeline.shots.at(-1).end, duration);
  }
});
