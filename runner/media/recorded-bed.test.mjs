import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeAudio, remixTrainingSoundtrack } from './renderer.mjs';
import { command, ffmpeg } from './process.mjs';
import { inspectInstagramMp4 } from './instagram-export.mjs';
import { designSound } from './sound-design.mjs';
import { soundtrackFor } from './training-soundtracks.mjs';

const duration = 28.12;
const legacy = { visualTreatment: 'model-training', audioMode: 'score', voiceover: 'off', scenes: [{ duration }] };
const selected = { ...legacy, trainingSoundtrack: 'arcade-action-v1', soundtrackSelected: true };
async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'training-bed-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('new recordings play at their absolute timestamps, with only four neutral action cues and a pre-catch break', async (t) => {
  const dir = await temp(t);
  for (const key of ['arcade-action-v1', 'arcade-groove-v1']) {
    const plan = { ...selected, trainingSoundtrack: key };
    assert.deepEqual(designSound(plan).cues.map((c) => c.event), ['launch', 'miss', 'bias', 'catch']);
    const full = await readFile((await composeAudio(plan, dir, duration)).output);
    assert.equal(full.readUInt16LE(22), 2);
    const rate = full.readUInt32LE(24); assert.equal(rate, 48000);
    // Start inside the launch/impact interval, then inside the accelerated training sequence.
    for (const start of [1.36, 20.125, 25.3]) {
      const cut = await readFile((await composeAudio({ ...plan, title: 'Edited title' }, dir, duration, start, duration - start - 0.8)).output);
      const a = Math.round(rate * 0.1), b = Math.round(rate * 0.70), first = Math.round(start * rate);
      assert.deepEqual(cut.subarray(44 + 4 * a, 44 + 4 * b), full.subarray(44 + 4 * (first + a), 44 + 4 * (first + b)));
    }
    const energy = (a, b) => {
      let total = 0, samples = 0;
      for (let i = Math.floor(a * rate); i < Math.floor(b * rate); i += 8) {
        const left = full.readInt16LE(44 + 4 * i), right = full.readInt16LE(46 + 4 * i);
        total += left * left + right * right; samples++;
      }
      return Math.sqrt(total / (2 * samples));
    };
    assert.ok(energy(25.31, 25.56) < 0.4 * energy(25.70, 25.88), 'The picture holds its breath before the catch');
  }
});

test('the old score, voice-only, quiet and missing-asset behaviors are explicit', async (t) => {
  const dir = await temp(t);
  assert.equal(soundtrackFor(legacy), null);
  assert.ok(designSound(legacy).cues.length > 40);
  assert.deepEqual(designSound({ ...selected, trainingSoundtrack: 'speech-only' }), { mode:'narration',score:false,cues:[] });
  assert.equal(designSound({ ...selected, trainingSoundtrack: 'off' }).score, false);
  assert.deepEqual(designSound({ ...selected, soundtrackSelected:false, soundPreference:'quiet' }), { mode:'quiet',score:false,cues:[] });
  const narrow = { ...selected, scenes: [{duration: 2}] };
  await assert.rejects(composeAudio(narrow, dir, 2, 0, 0, dir), /unavailable on this runner/);
  const recovered = await composeAudio({ ...narrow, soundtrackSelected:false }, dir, 2, 0, 0, dir);
  assert.equal(recovered.fallbackSoundtrack, 'arcade-action-v1');
  assert.ok((await readFile(recovered.output)).subarray(44).some(Boolean));
});

test('soundtrack replacement stream-copies the approved H.264 packets and preserves its duration', async (t) => {
  const dir = await temp(t), original = new URL('../../public/example-reel.mp4', import.meta.url);
  const picture = await readFile(original), seconds = inspectInstagramMp4(picture).duration;
  const sourceDuration = seconds + 1;
  const plan = { ...selected, scenes: [{duration: sourceDuration}] };
  const output = join(dir,'comparison.mp4');
  const result = await remixTrainingSoundtrack({ plan, picture, workDir: dir, outputPath: output, trimStart: 0.7, trimEnd: 0.3 });
  assert.ok(Math.abs(result.duration-seconds) < 1e-6);
  const hash = async (path) => (await command(ffmpeg, ['-loglevel','error','-i',path,'-map','0:v:0','-c:v','copy','-f','hash','-hash','sha256','-'])).stdout.trim();
  assert.equal(await hash(output),await hash(original.pathname));
  const info = inspectInstagramMp4(await readFile(output));
  assert.equal(info.duration,seconds); assert.equal(info.compatible,true);
});
