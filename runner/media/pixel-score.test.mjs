import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createPictureTiming } from './pixel-motion.mjs';
import { prepareGpuSequence, createCueSheet, VIDEO_FPS } from './editor-cues.mjs';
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

test('irregular adjacent trace shots keep the same die, simultaneous compute, and four separate writes', () => {
  const views = ['package','cutaway','cutaway','one-lane','one-lane','lanes','memory','lanes','payoff'];
  const durations = [1,2.5,4.5,4,4,4,2.5,3,2.625];
  const {plan,sheet,paint} = fixture(views, {scenes: views.map((v,i) => scene(v,durations[i]))});
  const normalized = prepareGpuSequence(plan);
  assert.deepEqual(normalized.gpuSequence.track, {first:3, end:5, start:8, finish:16});
  assert.deepEqual(normalized.scenes.slice(3,5).map(s=>s.presentation.view), ['dispatch','dispatch']);
  assert.ok(normalized.scenes.slice(3,5).every(s => s.presentation.labels === 'none' && !s.presentation.readouts.length));
  const track = sheet.cues.filter(c => [3,4].includes(c.sceneIndex));
  assert.deepEqual(track.map(c=>c.index), [0,1,2,3]);
  const single = fixture(['package','cutaway','cutaway','dispatch','lanes','memory','lanes','payoff'], {
    scenes: [scene('package',1),scene('cutaway',2.5),scene('cutaway',4.5),scene('dispatch',8),scene('lanes',4),
      scene('memory',2.5),scene('lanes',3),scene('payoff',2.625)]
  });
  for (const f of [9*24,12*24-1,12*24,12*24+1,15*24]) {
    const i=f<12*24?3:4;
    assert.ok(paint(i,f).equals(single.paint(3,f)), 'Splitting a shot restarts the tracked packet at frame '+f);
  }
  const simultaneous = sheet.scenes[5].cues[0];
  assert.equal(simultaneous.event,'compute');
  for (const x of [32,64,96,128]) {
    assert.notDeepEqual(rgb(paint(5,simultaneous.frame-1),x-9,64),[183,239,207]);
    assert.deepEqual(rgb(paint(5,simultaneous.frame),x-9,64),[183,239,207]);
  }
  const writes=sheet.scenes[8].cues.filter(c => c.event==='output-write');
  assert.deepEqual(writes.map(c => c.index),[0,1,2,3]);
  for (const cue of writes) assert.deepEqual(rgb(paint(8,cue.frame),[32,64,96,128][cue.index]-4,115),[112,97,73]);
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

test('a default pump keeps its artwork and places each squeeze on the shared music clock', () => {
  const views = ['phase','phase','phase','phase'];
  const plan = {diagram:'peristaltic-pump', visualMode:undefined, scenes:views.map(v=>scene(v,2.5))};
  const steady = fixture(views,{...plan,motionArc:'steady'});
  const faster = fixture(views,{...plan,motionArc:'accelerating'});
  assert.equal(faster.plan.visualMode,undefined);
  const pinches=faster.sheet.cues.filter(c => c.event === 'roller-pinch');
  assert.ok(pinches.length>=8);
  assert.ok(pinches[1].frame-pinches[0].frame > pinches.at(-1).frame-pinches.at(-2).frame);
  const rotor= createPictureTiming(faster.plan);
  for (const cue of pinches) {
    const shot = faster.sheet.scenes[cue.sceneIndex];
    const pose=rotor(cue.sceneIndex,(cue.frame-shot.startFrame)/VIDEO_FPS);
    const angle = 1.44 * Math.PI + pose.pumpTime * 0.66;
    const rollerOffset = (angle - 1.5*Math.PI)/(Math.PI*2/3);
    assert.ok(Math.abs(rollerOffset - Math.round(rollerOffset)) < 1e-7);
  }
  assert.ok(!steady.paint(2,135).equals(faster.paint(2,135)));
  assert.ok(faster.paint(2,135).equals(faster.paint(2,135)));
  const covered = createCueSheet({...faster.plan,artDirection:{key:'painted'},visualMode:'illustrated'});
  assert.ok(covered.cues.length===4 && covered.cues.every(c=> c.event==='shot-emphasis'));
  const untouched = createCueSheet({...faster.plan,motionArc:'reference'});
  assert.equal(untouched.cues.length,0);
});
