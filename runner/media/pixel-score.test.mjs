import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createCueSheet, VIDEO_FPS } from './editor-cues.mjs';
import { createPixelPlate } from './pixel-explainer.mjs';
import { command, ffmpeg } from './process.mjs';
import { renderDraft } from './renderer.mjs';

const geometry = { width: 160, x: 0, y: 0, zoom: 1, focusX: 0.5, focusY: 0.5 };
function scene(view, duration = 2) {
  return {
    color: '#102042',
    duration,
    marks: [],
    headline: 'Follow one value',
    detail: '',
    presentation: {
      phase: 'operation',
      view,
      labels: 'none',
      overlay: 'none',
      backdrop: 'plain',
      reveal: 'cut',
      progressStart: 0,
      progressEnd: 1,
      focusX: 0.5,
      focusY: 0.5,
      motionRate: 1,
      framing: 'wide',
      labelDelay: 0,
      readouts: []
    }
  };
}
function fixture(views, overrides = {}) {
  const plan = {
    format: 'pixel-explainer',
    diagram: 'gpu-parallel-lanes',
    visualMode: 'pixel-score',
    motionArc: 'accelerating',
    scenes: views.map((v) => scene(v)),
    formatMapping: { audioEvidence: { status: 'silent' } },
    ...overrides
  };
  const sheet = createCueSheet(plan);
  const draw = createPixelPlate(plan);
  function paint(index, frame) {
    const c = createCanvas(160, 148);
    const shot = sheet.scenes[index];
    const time = frame / VIDEO_FPS;
    const local = (frame - shot.startFrame) / VIDEO_FPS;
    draw(
      c.getContext('2d'),
      plan.scenes[index],
      index,
      local / plan.scenes[index].duration,
      local,
      time,
      geometry,
      time
    );
    return Buffer.from(c.data());
  }
  return { plan, sheet, paint };
}
function rgb(pixels, x, y) {
  const start = (y * 160 + x) * 4;
  return [...pixels.subarray(start, start + 3)];
}

test('parallel operations share the hit frame, then four destination cells latch separately', () => {
  const { sheet, paint } = fixture(['package', 'lanes', 'outputs']);
  const hit = sheet.scenes[1].cues[0].frame;
  const before = paint(1, hit - 1),
    after = paint(1, hit);
  for (const x of [32, 64, 96, 128]) {
    assert.notDeepEqual(rgb(before, x - 9, 64), [183, 239, 207]);
    assert.deepEqual(rgb(after, x - 9, 64), [183, 239, 207]);
  }
  for (const [i, cue] of sheet.scenes[2].cues.entries()) {
    const x = [32, 64, 96, 128][i] - 4;
    assert.notDeepEqual(rgb(paint(2, cue.frame - 1), x, 115), [112, 97, 73]);
    assert.deepEqual(rgb(paint(2, cue.frame), x, 115), [112, 97, 73]);
    assert.deepEqual(rgb(paint(2, sheet.scenes[2].endFrame - 1), x, 115), [112, 97, 73]);
  }
});

test('the payoff reframes on its musical frame and absolute seeks reproduce the same pixel image', () => {
  const { sheet, paint } = fixture(['outputs', 'payoff']);
  const cue = sheet.scenes[1].cues[0];
  const before = paint(1, cue.frame - 1),
    hit = paint(1, cue.frame),
    final = paint(1, cue.frame + 10);
  assert.notDeepEqual(rgb(before, 15, 40), rgb(hit, 15, 40));
  assert.notDeepEqual(rgb(hit, 97, 50), rgb(final, 97, 50));
  assert.ok(paint(1, cue.frame).equals(hit));
});

test('tracking the input through a chip moves its full die geometry at each camera position', () => {
  const { sheet, paint } = fixture(['dispatch'], { scenes: [scene('dispatch', 8)] });
  const shots = [sheet.scenes[0].startFrame, ...sheet.cues.map((cue) => cue.frame + 2)];
  for (let i = 1; i < shots.length; i++) {
    const before = paint(0, shots[i - 1]), after = paint(0, shots[i]);
    let changed = 0;
    for (let px = 0; px < before.length; px += 4) {
      if (Math.abs(before[px + 1] - after[px + 1]) > 16) changed++;
    }
    assert.ok(changed > 160 * 148 * 0.17, 'The tracked view must reframe the actual mechanism');
  }
});

test('legacy GPU memory, one-lane and output-pixel views can play with authored motion time', () => {
  const { paint, sheet } = fixture(['memory', 'one-lane', 'payoff'], { visualMode: undefined });
  for (const indexed of sheet.scenes) assert.ok(paint(indexed.index, indexed.startFrame + 9).some(Boolean));
});

test('a trimmed pixel-score export edits the headline offline even with a stale illustration manifest', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reel-pixel-score-test-'));
  try {
    const { plan } = fixture(['package'], { artDirection: { key: 'missing' } });
    const result = await renderDraft({
      plan,
      workDir: dir,
      outputPath: path.join(dir, 'edit.mp4'),
      overlayTitle: 'Trace this GPU',
      trimStart: 0.5,
      trimEnd: 0.9
    });
    assert.equal(result.duration, 0.6);
    const decoded = await command(ffmpeg, ['-v', 'error', '-i', result.outputPath, '-f', 'null', '-']);
    assert.equal(decoded.code, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
