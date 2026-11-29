import test from 'node:test';
import assert from 'node:assert/strict';
import { createCueSheet, cuePose, VIDEO_FPS } from './editor-cues.mjs';
import { designSound, mixOriginalCues } from './sound-design.mjs';

function fixture() {
  const subjects = [
    ['package', 1],
    ['package', 2.5],
    ['cutaway', 4.5],
    ['dispatch', 8],
    ['memory', 4],
    ['one-lane', 2.5],
    ['lanes', 2],
    ['outputs', 1],
    ['payoff', 2],
    ['package', 0.62]
  ];
  return {
    diagram: 'gpu-parallel-lanes',
    visualMode: 'pixel-score',
    motionArc: 'accelerating',
    audioMode: 'score',
    scenes: subjects.map(([view, duration]) => ({ duration, presentation: { view } }))
  };
}

test('the action pose, musical subdivision and first audible sample share a full-timeline frame', () => {
  const plan = fixture(),
    sheet = createCueSheet(plan),
    foley = designSound(plan);
  assert.equal(sheet.fps, VIDEO_FPS);
  assert.equal(foley.cues.length, sheet.cues.length);
  for (const [i, cue] of sheet.cues.entries()) {
    assert.equal(cue.frame, sheet.clock.stepFrames[cue.tick]);
    assert.equal(cue.at, cue.frame / VIDEO_FPS);
    assert.ok(
      cue.frame >= sheet.scenes[cue.sceneIndex].startFrame &&
        cue.frame < sheet.scenes[cue.sceneIndex].endFrame
    );
    assert.equal(cuePose(cue, cue.frame - 1).progress, 0);
    assert.equal(cuePose(cue, cue.frame).hit, 1);
    assert.equal(cuePose(cue, cue.frame).progress, 1);
    assert.equal(foley.cues[i].at, cue.at);
    const clip = mixOriginalCues([foley.cues[i]], 24000, cue.at - 1 / VIDEO_FPS, 2000);
    assert.ok(clip.subarray(0, 1000).every((v) => v === 0));
    assert.ok(clip.subarray(1000, 1100).some((v) => Math.abs(v) > 0.05));
  }
  const outputs = sheet.cues.filter((c) => c.event === 'output-write');
  assert.deepEqual(
    outputs.map((c) => c.index),
    [0, 1, 2, 3]
  );
  assert.ok(outputs[1].frame - outputs[0].frame > outputs[3].frame - outputs[2].frame);
  const widths = sheet.clock.stepFrames.filter((_, i) => i % 4 === 0);
  assert.ok(widths[1] - widths[0] > widths.at(-1) - widths.at(-2));
  assert.ok(sheet.clock.endBpm > sheet.clock.startBpm + 40);
});

test('title and trim edits reuse the authored transport; direction and shot changes invalidate it', () => {
  const plan = fixture(),
    saved = createCueSheet(plan);
  plan.editorCues = JSON.parse(JSON.stringify(saved));
  plan.title = 'A new opening';
  plan.trimStart = 0.4;
  assert.equal(createCueSheet(plan), plan.editorCues);
  plan.motionArc = 'steady';
  const steady = createCueSheet(plan);
  assert.notEqual(steady, plan.editorCues);
  assert.equal(steady.clock.startBpm, steady.clock.endBpm);
  plan.motionArc = 'accelerating';
  plan.scenes[2].duration += 0.4;
  assert.notEqual(createCueSheet(plan), plan.editorCues);
  plan.visualMode = 'illustrated';
  assert.ok(createCueSheet(plan).cues.every(c => c.event === 'shot-emphasis'));
  plan.motionArc = 'reference';
  assert.deepEqual(createCueSheet(plan).cues, []);
});
