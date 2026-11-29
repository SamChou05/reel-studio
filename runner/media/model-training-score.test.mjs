import assert from 'node:assert/strict';
import test from 'node:test';
import { trainingTimeline } from './model-training-timeline.mjs';
import { createCueSheet, prepareGpuSequence } from './editor-cues.mjs';
import { designSound, mixOriginalCues, renderMusicBed } from './sound-design.mjs';

const duration = 28.12,
  rate = 12000;
const plan = {
  visualTreatment: 'model-training',
  audioMode: 'score',
  motionArc: 'accelerating',
  scenes: [{ duration: 5 }, { duration: 11 }, { duration: duration - 16 }]
};
const timeline = trainingTimeline(plan);
const named = (id) => timeline.cues.find((c) => c.event === id);
const time = (name) => named(name).at;
const projection = (cues) => cues.map(({ event, at, frame, index, label }) => [event, at, frame, index, label]);

function energy(pcm, start, end) {
  let sum = 0;
  const lo = Math.round(start * rate),
    hi = Math.round(end * rate);
  for (let i = lo; i < hi; i++) sum += pcm[i] ** 2;
  return Math.sqrt(sum / (hi - lo));
}
function harmonic(pcm, start, note) {
  const frequency = 440 * 2 ** ((note - 69) / 12),
    n = Math.round(0.1 * rate),
    first = Math.round(start * rate);
  let x = 0,
    y = 0;
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * frequency * i) / rate,
      sample = pcm[first + i] * Math.sin((Math.PI * i) / n) ** 2;
    x += sample * Math.cos(a);
    y += sample * Math.sin(a);
  }
  return Math.hypot(x, y) / n;
}

test('the arcade score and editor use the same prediction, comparison, update, rest and catch frames', () => {
  const sheet = createCueSheet(plan),
    { cues } = designSound(plan);
  assert.deepEqual(projection(sheet.cues), projection(timeline.cues));
  assert.deepEqual(projection(cues), projection(timeline.cues.filter((c) => c.event !== 'rest')));
  const byName = (n) => cues.filter((c) => c.event === n);
  assert.equal(byName('iterate-predict').length, 13);
  assert.equal(
    new Set(['iterate-predict', 'iterate-compare', 'iterate-update'].map((n) => byName(n)[0].kind)).size,
    3
  );
  assert.ok(
    byName('iterate-update').at(-1).at - byName('iterate-predict').at(-1).at <
      (byName('iterate-update')[0].at - byName('iterate-predict')[0].at) / 3
  );
  assert.equal(prepareGpuSequence(plan), plan);
  const saved = { ...plan, editorCues: structuredClone(sheet) };
  assert.equal(createCueSheet({ ...saved, title: 'Another star?' }), saved.editorCues);
  assert.notEqual(createCueSheet({ ...saved, visualTreatment: 'gpu-cooling' }), saved.editorCues);
});

test('the groove includes a recognizable returning melody, an exact pre-catch rest, and a consonant landing', () => {
  const frames = Math.ceil(rate * duration),
    side = new Float32Array(frames);
  const score = renderMusicBed(plan, rate, 0, frames, side),
    fx = mixOriginalCues(designSound(plan).cues, rate, 0, frames);
  const mix = Float32Array.from(score, (x, i) => x + fx[i]);
  const restStart = Math.ceil(time('rest') * rate),
    landing = Math.round(time('catch') * rate);
  for (const stem of [score, side, fx]) assert.ok(stem.subarray(restStart, landing).every((x) => x === 0));
  assert.ok(time('catch') - time('rest') > 0.32);
  assert.ok(energy(mix, time('catch'), time('catch') + 0.18) > 0.12);
  assert.ok(energy(mix, 22, 23.7) > energy(mix, 7.98, 10.35) * 1.15);
  for (const [begin, next] of [
    ['example', 'model'],
    ['retry', 'iterate-predict']
  ]) {
    const start = time(begin),
      beat = (time(next) - start) / 4;
    for (const [offset, note] of [
      [0, 70],
      [0.76, 72],
      [1.29, 67],
      [2.64, 75]
    ]) {
      const t = start + offset * beat + 0.049,
        h = harmonic(score, t, note);
      assert.ok(
        h > 0.009 && h > 1.6 * Math.max(harmonic(score, t, note - 1), harmonic(score, t, note + 1)),
        `${begin} MIDI ${note}`
      );
    }
  }
  assert.ok(harmonic(score, time('catch') + 0.07, 75) > 0.018);
});

test('trim and title edits preserve the full score, foley and stereo width; quiet, effects and speech controls still apply', () => {
  const frames = Math.ceil(duration * rate),
    side = new Float32Array(frames),
    { cues } = designSound(plan);
  const score = renderMusicBed(plan, rate, 0, frames, side),
    fx = mixOriginalCues(cues, rate, 0, frames);
  for (const start of [1.42, 10.565, 20.18, 24.66, 25.54]) {
    const n = Math.round(0.42 * rate),
      offset = Math.round(start * rate),
      trimmedSide = new Float32Array(n);
    const cut = renderMusicBed({ ...plan, title: 'Better guesses' }, rate, start, n, trimmedSide);
    assert.deepEqual(cut, score.slice(offset, offset + n));
    assert.deepEqual(trimmedSide, side.slice(offset, offset + n));
    assert.deepEqual(mixOriginalCues(cues, rate, start, n), fx.slice(offset, offset + n));
  }
  const quiet = { ...plan, soundPreference: 'quiet' };
  assert.deepEqual(designSound(quiet), { mode: 'quiet', score: false, cues: [] });
  assert.equal(renderMusicBed(quiet, rate, 0, 200), null);
  const narration = designSound({ ...plan, voiceover: 'on' });
  assert.equal(narration.mode, 'narration');
  assert.ok(narration.cues.every((c, i) => c.gain < cues[i].gain));
  const effectsPlan = {
    ...plan,
    formatMapping: {
      audioEvidence: {
        status: 'analyzed',
        events: [{ start: 0, end: 1, label: 'keyboard tapping', confidence: 0.89 }]
      }
    }
  };
  assert.equal(designSound(effectsPlan).mode, 'effects');
  assert.equal(renderMusicBed(effectsPlan, rate, 0, 200), null);
});
