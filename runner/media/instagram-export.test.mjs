import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { performJob } from '../jobs.mjs';
import { command, ffmpeg } from './process.mjs';
import { inspectInstagramMp4, prepareInstagramVideo } from './instagram-export.mjs';
import { renderDraft } from './renderer.mjs';

const plan = {
  title: 'Cooling the chip',
  caption: 'A wave moves through the card.',
  handle: 'test',
  audioMode: 'score',
  scenes: [
    {
      duration: 3.25,
      motif: 'slide',
      headline: 'Air flows',
      detail: 'Heat leaves the cooler.',
      color: '#304350',
      marks: [{ shape: 'circle', color: '#dba862', x: 45, y: 40, w: 35, h: 35, rotation: 0 }]
    }
  ]
};
const run = (args) =>
  command(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { timeout: 30000 });
const packetHash = async (file, stream) =>
  (await run(['-i', file, '-map', '0:' + stream + ':0', '-c', 'copy', '-f', 'hash', '-'])).stdout;

test('fresh exports are stereo 128k AAC, use faststart without edits, and pass through publishing unchanged', async (t) => {
  const dir = await mkdtemp(join(os.tmpdir(), 'instagram-export-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'current.mp4');
  await renderDraft({ plan, workDir: dir, outputPath: file });
  const data = await readFile(file);
  const info = inspectInstagramMp4(data);
  assert.equal(info.duration, 3.25);
  assert.equal(info.channels, 2);
  assert.equal(info.sampleRate, 48000);
  assert.ok(info.audioBitrate > 120000 && info.audioBitrate < 135000);
  assert.equal(info.audioDuration, 3.25);
  assert.equal(info.fastStart, true);
  assert.equal(info.editLists, false);
  assert.equal(await prepareInstagramVideo(data, dir), data);

  const wrapped = join(dir, 'wrapped.mp4');
  await run(['-i', file, '-map', '0:v', '-map', '0:a', '-c', 'copy', '-use_editlist', '1', wrapped]);
  const old = await readFile(wrapped);
  assert.ok(inspectInstagramMp4(old).editLists);
  const corrected = await prepareInstagramVideo(old, dir);
  const packed = join(dir, 'packed.mp4');
  await writeFile(packed, corrected);
  assert.ok(inspectInstagramMp4(corrected).compatible);
  assert.equal(await packetHash(packed, 'v'), await packetHash(wrapped, 'v'));
  assert.equal(await packetHash(packed, 'a'), await packetHash(wrapped, 'a'));

  // A silent clip has a tiny measured bitrate at every encoder setting. Check the declared
  // target so an old 96k file upgrades once and a newly prepared silent track passes through.
  const quiet = join(dir, 'quiet96.mp4');
  await run([
    '-i',
    file,
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=stereo',
    '-t',
    '3.25',
    '-map',
    '0:v',
    '-map',
    '1:a',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    quiet
  ]);
  assert.equal(inspectInstagramMp4(await readFile(quiet)).audioCompatible, false);
  const silent = await prepareInstagramVideo(await readFile(quiet), dir);
  assert.ok(inspectInstagramMp4(silent).audioCompatible);
  assert.equal(await prepareInstagramVideo(silent, dir), silent);
});

test('the publishing job prepares a legacy draft without re-encoding or dropping any picture frame', async (t) => {
  const dir = await mkdtemp(join(os.tmpdir(), 'instagram-legacy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const prior = join(dir, 'prior.mp4'),
    output = join(dir, 'prepared.mp4');
  await run([
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=160x240:rate=24',
    '-f',
    'lavfi',
    '-i',
    'anoisesrc=sample_rate=48000:seed=13',
    '-t',
    '3.25',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-ac',
    '2',
    '-use_editlist',
    '1',
    prior
  ]);
  const old = await readFile(prior);
  assert.equal(inspectInstagramMp4(old).compatible, false);
  const prepared = await performJob({
    job: { type: 'publish', draft: { id: 'example', mediaId: 'stored' }, account: { platform: 'instagram' } },
    studio: { media: async () => old },
    workDir: dir,
    publisher: async ({ video }) => video
  });
  await writeFile(output, prepared);
  const info = inspectInstagramMp4(prepared);
  assert.ok(info.compatible);
  assert.equal(info.duration, 3.25);
  assert.equal(await packetHash(output, 'v'), await packetHash(prior, 'v'));
  const frames = async (file) =>
    (await run(['-i', file, '-an', '-f', 'framemd5', '-'])).stdout.split('\n').filter((l) => /^0,/.test(l));
  assert.deepEqual(await frames(output), await frames(prior));
  const wav = async (file) => {
    const out = file + '.pcm';
    await run(['-i', file, '-vn', '-ac', '1', '-ar', '12000', '-f', 's16le', out]);
    const bytes = await readFile(out);
    return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
  };
  const a = await wav(prior),
    b = await wav(output);
  for (const start of [1600, 20000, 35500]) {
    let best = -Infinity,
      shift = 0;
    for (let lag = -450; lag <= 450; lag++) {
      let corr = 0;
      for (let j = 0; j < 1200; j++) corr += a[start + j] * b[start + j + lag];
      if (corr > best) {
        best = corr;
        shift = lag;
      }
    }
    assert.ok(Math.abs(shift) <= 1, 'Audio onset shifted by ' + shift + ' samples');
  }
  assert.equal(await prepareInstagramVideo(prepared, dir), prepared);
});
