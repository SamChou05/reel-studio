import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { playableCues } from '../../lib/studio/inspection.mjs';
import { createCueSheet } from './editor-cues.mjs';
import { trainingTimeline } from './model-training-timeline.mjs';
import { composeAudio } from './renderer.mjs';
import { fitTrainingPerformance } from './score-time-fit.mjs';
import { designSound, renderMusicBed } from './sound-design.mjs';
import { scoredDuration, scoredTrainingMarks, trainingScoreAnchors } from './training-score-marks.mjs';
import { defaultTrainingSoundtrack, soundtrackFor } from './training-soundtracks.mjs';

const makePlan = (duration = scoredDuration) => ({
  visualTreatment: 'model-training', diagram: 'model-training', visualMode: 'pixel-score',
  voiceover: 'off', audioMode: 'score', trainingSoundtrack: 'action-score-v1', soundtrackSelected: true,
  duration, scenes: [{ duration }],
});

test('only explicit model-training comparisons use the marked score, with no added foley or synthetic bed', () => {
  const plan = makePlan();
  assert.equal(defaultTrainingSoundtrack, 'arcade-action-v1');
  assert.equal(soundtrackFor({ ...plan, visualTreatment: 'gpu-cooling' }), null);
  assert.deepEqual(designSound(plan), { mode: 'score', score: true, cues: [] });
  assert.equal(renderMusicBed(plan, 12000, 0, 120), null);
  const marks = scoredTrainingMarks(plan);
  assert.equal(marks.length, 17);
  for (const [label, frame] of [['Hit the rail', 39], ['First dial settles',278], ['Second dial settles',303], ['Catch the star',615]]) {
    assert.equal(marks.find((m) => m.label === label).frame, frame);
  }
  assert.deepEqual(playableCues(plan, 25, 2), [
    { at: 0.2083, label: 'Hold for the catch' }, { at: 0.625, label: 'Catch the star' },
  ]);
});

test('alternate timelines pin actual musical attacks to new cue frames and retain pitch between contacts', () => {
  const rate = 12000;
  const samples = Math.round(rate * scoredDuration), source = Buffer.alloc(samples * 4);
  const sample = (frame) => Math.round(frame * rate / 24);
  const eventFrames = [34, 39, 278, 401, 615];
  for (let i = 0; i < samples; i++) {
    const value = Math.round(4000 * Math.sin(2 * Math.PI * 440 * i / rate));
    source.writeInt16LE(value, 4*i); source.writeInt16LE(-value, 4*i+2);
  }
  for (const frame of eventFrames) source.writeInt16LE(31000, 4*sample(frame));
  assert.equal(fitTrainingPerformance(source, makePlan(), rate), source);
  for (const duration of [19.7, 36.8]) {
    const plan = makePlan(duration);
    const sheet = createCueSheet(plan);
    // A saved comparison can use an approved catch that was one frame late.
    plan.editorCues = { ...sheet, cues: sheet.cues.map((c) => c.event === 'catch' ? {...c, frame: c.frame + 1} : c) };
    const result = fitTrainingPerformance(source, plan, rate);
    assert.equal(result.length, Math.round(duration * rate) * 4);
    const map = new Map(trainingScoreAnchors(plan).map((p) => [p.source,p.target]));
    assert.equal(map.get(615), trainingTimeline(plan).cues.find((c) => c.event === 'catch').frame + 1);
    for (const frame of eventFrames) assert.equal(result.readInt16LE(4*sample(map.get(frame))),31000);
    const start = Math.round(rate * 3.1), length = Math.round(rate * 0.25);
    let rising = 0;
    for (let i = start + 1; i < start + length; i++) {
      if (result.readInt16LE(i*4) >= 0 && result.readInt16LE((i-1)*4) < 0) rising++;
    }
    assert.ok(Math.abs(rising * rate / length - 440) < 18);
  }
});

test('a real trimmed export reads the same stereo performance through the catch as the full mix', async (t) => {
  const dir = await mkdtemp(join(tmpdir(),'scored-to-picture-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const duration = 22.3, start = 18.3, plan = makePlan(duration);
  const complete = await readFile((await composeAudio(plan,dir,duration)).output);
  const section = await readFile((await composeAudio(plan,dir,duration,start,0.5)).output);
  const rate = section.readUInt32LE(24), stride = 4;
  const inset = Math.round(rate * 0.1), end = Math.round((duration - start - 0.6) * rate), offset = Math.round(start*rate);
  assert.equal(rate,48000);
  assert.deepEqual(section.subarray(44 + inset*stride,44 + end*stride),complete.subarray(44 + (offset+inset)*stride,44 + (offset+end)*stride));
});
