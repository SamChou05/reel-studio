import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { designSound } from './sound-design.mjs';
import { composeAudio } from './renderer.mjs';

function plan(diagram, status = 'analyzed') {
  const evidence = {
    status,
    description: 'Measured fixture audio.',
    events: [{ start: 0.5, end: 1.4, label: 'Power drill', confidence: 0.9 }],
    onsets: [0.5, 3.4],
  };
  return {
    diagram,
    audioMode: 'narration',
    audioCues: [0.5, 3.4],
    formatMapping: { audioEvidence: evidence },
    scenes: [
      {
        duration: 2,
        sourceStart: 0,
        sourceEnd: 2,
        presentation: { phase: 'exterior', reveal: 'cut', labels: 'none' },
      },
      {
        duration: 2,
        sourceStart: 2,
        sourceEnd: 4,
        presentation: {
          phase: 'operation',
          reveal: 'wipe',
          transitionSeconds: 0.2,
          labels: 'parts',
          labelDelay: 0.5,
        },
      },
    ],
  };
}
function rms(buffer, start, end) {
  const rate = buffer.readUint32LE(24),
    from = Math.floor(start * rate),
    to = Math.floor(end * rate);
  let energy = 0;
  for (let i = from; i < to; i++) energy += (buffer.readInt16LE(44 + i * 2) / 32768) ** 2;
  return Math.sqrt(energy / (to - from));
}
test('CPU and GPU render distinct original effects at mapped scene changes and measured onsets', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'reel-sound-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  let prior;
  for (const diagram of ['cpu-instruction', 'gpu-parallel-lanes']) {
    const result = await composeAudio(plan(diagram), folder, 4);
    assert.equal(result.kind, 'original-effects');
    const wav = await readFile(result.output);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(rms(wav, 1.75, 1.9), 0);
    assert.ok(rms(wav, 2.037, 2.1) > 0.013, 'mapped transition should be audible in the WAV');
    assert.ok(rms(wav, 3.405, 3.455) > 0.008, 'mapped source onset should be audible in the WAV');
    assert.ok(rms(wav, 2.5, 2.535) > 0.007, 'part label reveal receives its own quieter tick');
    if (prior) assert.notDeepEqual(wav, prior);
    prior = wav;
  }
});
test('measured speech, silence, unavailable audio and explicit voice direction stay distinct', () => {
  const base = plan('cpu-instruction');
  assert.equal(designSound(base).mode, 'effects');
  base.formatMapping.audioEvidence.transcript = 'A drill motor spins the gears.';
  assert.equal(designSound(base).mode, 'narration');
  assert.equal(designSound({ ...base, voiceover: 'off' }).mode, 'effects');
  assert.equal(designSound(plan('gpu-parallel-lanes', 'unavailable')).mode, 'narration');
  assert.equal(designSound(plan('gpu-parallel-lanes', 'silent')).cues.length, 0);
  const manual = designSound({ ...plan('cpu-instruction', 'no_track'), voiceover: 'on' });
  assert.equal(manual.mode, 'narration');
  assert.equal(manual.score, false);
});
