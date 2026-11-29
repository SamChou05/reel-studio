import test from 'node:test';
import assert from 'node:assert/strict';
import { createCueSheet } from './editor-cues.mjs';
import { designSound, mixOriginalCues, renderMusicBed } from './sound-design.mjs';

const base = {
  diagram: 'gpu-parallel-lanes',
  format: 'pixel-explainer',
  visualTreatment: 'machine-cutaway',
  soundPreference: 'score',
  audioMode: 'score',
  motionArc: 'accelerating',
  title: 'Follow a pixel',
  scenes: [{ duration: 3 }, { duration: 3 }, { duration: 3 }, { duration: 3 }],
  formatMapping: {
    sourceDuration: 12,
    audioEvidence: { status: 'analyzed', events: [{ label: 'Music', confidence: 0.9, start: 0, end: 12 }] }
  }
};

test('the physical score is opt-in, trim stable and independent of title text', () => {
  const rate = 8000,
    n = 12 * rate,
    side = new Float32Array(n);
  const full = renderMusicBed(base, rate, 0, n, side);
  const trimmedSide = new Float32Array(rate * 2);
  const crop = renderMusicBed({ ...base, title: 'The cooler lifts' }, rate, 3.25, rate * 2, trimmedSide);
  assert.deepEqual(crop, full.slice(3.25 * rate, 5.25 * rate));
  assert.deepEqual(trimmedSide, side.slice(3.25 * rate, 5.25 * rate));
  assert.ok(side.some((v) => Math.abs(v) > 0.01));
  const legacy = { ...base };
  delete legacy.visualTreatment;
  assert.notDeepEqual(renderMusicBed(legacy, rate, 0, rate), full.slice(0, rate));
  assert.deepEqual(designSound({ ...base, soundPreference: 'quiet' }).cues, []);
  assert.equal(renderMusicBed({ ...base, soundPreference: 'quiet' }, rate, 0, rate), null);
});

test('machine actions receive physical cues and a single fan coast without needing pixel profile or mapped views', () => {
  const sheet = createCueSheet(base),
    { cues } = designSound(base);
  for (const event of ['hook', 'cooler-unlatch', 'cooler-lift', 'compute', 'pixel-reveal'])
    assert.ok(sheet.cues.some((c) => c.event === event));
  assert.equal(sheet.cues.filter((c) => c.event === 'output-write').length, 4);
  assert.equal(cues.filter((c) => c.kind === 'fan-coast').length, 1);
  for (const c of sheet.cues) {
    const effect = cues.find((x) => x.frame === c.frame && x.event === c.event);
    assert.ok(effect && effect.machine && effect.at === c.at);
    const full = mixOriginalCues([effect], 24000, c.at, 4800);
    assert.ok(full.some((v) => Math.abs(v) > 0.001));
    const slice = mixOriginalCues([effect], 24000, c.at + 0.025, 1200);
    assert.deepEqual(slice, full.slice(600, 1800));
  }
});
