import test from 'node:test';
import assert from 'node:assert/strict';
import { measureMusicProfile, describeMusicProfile } from './music-profile.mjs';
const RATE = 16000;
function pcm(seconds, value) {
  const b = Buffer.alloc(2 * RATE * seconds);
  for (let i = 0; i < b.length / 2; i++)
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value(i / RATE, i))) * 32767), i * 2);
  return b;
}
function notes(bpm, hz = 440) {
  return pcm(16, (t) => {
    const phase = t % (60 / bpm);
    return phase < 0.12 ? 0.65 * Math.exp(-phase / 0.05) * Math.sin(2 * Math.PI * hz * phase) : 0;
  });
}
test('timed pitched notes yield their pulse, centroid and tonal character', () => {
  for (const expected of [90, 120, 150]) {
    const p = measureMusicProfile(notes(expected));
    assert.ok(Math.abs(p.tempoBpm - expected) <= 2);
    assert.ok(p.pulseConfidence >= 0.72);
    assert.equal(p.rhythmRegularity, 'regular');
    assert.ok(Math.abs(p.brightnessHz - 440) < 35);
    assert.ok(p.toneShare > 0.65);
    assert.ok(p.levelCurve.length > 1 && p.levelCurve.length <= 32);
    assert.match(describeMusicProfile(p), /recurring pulse/);
  }
});
test('steady seeded noise and silence do not invent a tempo or tonal center', () => {
  let seed = 17;
  const noise = measureMusicProfile(
    pcm(14, () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return 0.5 * (seed / 2 ** 31 - 1);
    })
  );
  assert.equal(noise.tempoBpm, undefined);
  assert.equal(noise.rhythmRegularity, 'indeterminate');
  assert.ok(noise.toneShare < 0.1 && noise.spectralFlatness > 0.3);
  assert.ok(noise.brightnessHz > 3000);
  assert.doesNotMatch(describeMusicProfile(noise), /BPM/);
  assert.equal(measureMusicProfile(Buffer.alloc(4 * RATE)), null);
});
test('level measurements retain crescendos without calling them beats', () => {
  const p = measureMusicProfile(pcm(16, (t) => (t < 8 ? 0.03 : 0.65) * Math.sin(2 * Math.PI * 850 * t)));
  assert.equal(p.tempoBpm, undefined);
  assert.ok(p.dynamicRangeDb > 19);
  assert.ok(p.levelCurve.at(-1).levelDb > p.levelCurve[0].levelDb + 20);
});
