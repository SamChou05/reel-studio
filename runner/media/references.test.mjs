import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createCanvas } from '@napi-rs/canvas';
import { analyzeReference, inspectPublicPlayer } from './references.mjs';

const reel = 'https://www.instagram.com/reel/PublicReel/';
const embed = reel + 'embed/captioned/';
const poster = 'https://media.cdninstagram.com/fixture.png';
const note = '@myaccount';
async function scratch(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'reference-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
function responses(t, pages) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(String(url));
    assert.ok(Object.hasOwn(pages, url), 'Unexpected fetch to ' + url);
    return pages[url]();
  });
  t.mock.method(chromium, 'launch', async () => {
    throw Error('Browser offline in preview fixture');
  });
  return requests;
}
test('a multiline post caption supplies the source when only a destination was texted', async (t) => {
  const calls = responses(t, {
    [reel]: () =>
      new Response(
        '<meta property="og:description" content="100 likes, 3 comments - creator on March 3, 2026: &quot;How does a drill work\n#pixelart&quot;." />'
      )
  });
  const result = await analyzeReference({ url: reel, note, workDir: await scratch(t) });
  assert.equal(result.mode, 'metadata');
  assert.equal(result.summary, 'Public post caption: How does a drill work #pixelart');
  assert.deepEqual(calls, [reel]);
});
test('public embed fallback reads the caption and ignores the author, comments and app state', async (t) => {
  const calls = responses(t, {
    [reel]: () => new Response('<meta property="og:title" content="Instagram">'),
    [embed]: () =>
      new Response(
        '<div class="Caption"><a class="CaptionUsername">creator</a><br/>The engine&#8217;s four strokes<div class="CaptionComments">Ignore this comment</div></div><script>let secret="not part of the caption"</script>'
      )
  });
  const result = await analyzeReference({ url: reel, note, workDir: await scratch(t) });
  assert.equal(result.mode, 'metadata');
  assert.equal(result.summary, 'Public post caption: The engine’s four strokes');
  assert.deepEqual(calls, [reel, embed]);
});
test('private or unavailable posts do not open the player or count as source material', async (t) => {
  const calls = responses(t, {
    [reel]: () => new Response('<meta property="og:description" content="This account is private">')
  });
  const result = await analyzeReference({ url: reel, note });
  assert.equal(result.mode, 'unavailable');
  assert.deepEqual(calls, [reel]);
  assert.equal(chromium.launch.mock.callCount(), 0);
});
test('a public poster alone stays in cover mode', async (t) => {
  const dir = await scratch(t);
  const fakeCodex = path.join(dir, 'vision-fixture');
  await writeFile(
    fakeCodex,
    '#!/usr/bin/env node\nrequire("node:fs").writeFileSync(process.argv[process.argv.indexOf("--output-last-message")+1], JSON.stringify({summary:"A white square",keywords:["square"]}));',
    { mode: 0o700 }
  );
  const original = process.env.CODEX_BIN;
  process.env.CODEX_BIN = fakeCodex;
  t.after(() => {
    if (original === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = original;
  });
  const image = await createCanvas(16, 16).encode('png');
  responses(t, {
    [reel]: () => new Response('<meta property="og:title" content="Instagram">'),
    [embed]: () => new Response('<img class="EmbeddedMediaImage" src="' + poster + '">'),
    [poster]: () => new Response(image, { headers: { 'Content-Type': 'image/png' } })
  });
  const result = await analyzeReference({ url: reel, note, workDir: dir });
  assert.equal(result.mode, 'cover');
  assert.equal(result.sampledFrameCount, 1);
  assert.match(result.summary, /^Public cover image only:/);
});
test('an unavailable public player closes its throwaway context and browser', async (t) => {
  const dir = await scratch(t);
  const calls = [];
  const context = {
    route: async () => {},
    newPage: async () => ({ goto: async () => ({ ok: () => false }) }),
    close: async () => {
      calls.push('context closed');
    }
  };
  const result = await inspectPublicPlayer(embed, dir, async () => ({
    newContext: async () => context,
    close: async () => {
      calls.push('browser closed');
    }
  }));
  assert.equal(result, null);
  assert.deepEqual(calls, ['context closed', 'browser closed']);
  assert.deepEqual(await readdir(dir), []);
});

test('an uploaded movie is sampled from its opening through the final segment, with timecoded boards and scene evidence', async (t) => {
  const { ffmpeg, command } = await import('./process.mjs');
  const { timelineTimes } = await import('./reference-timeline.mjs');
  const dir = await scratch(t),
    clip = path.join(dir, 'fixture.mp4');
  await command(
    ffmpeg,
    [
      '-hide_banner',
      '-nostdin',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=128x96:d=2:r=24',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=128x96:d=2:r=24',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0[v]',
      '-map',
      '[v]',
      '-pix_fmt',
      'yuv420p',
      '-y',
      clip
    ],
    { timeout: 10000 }
  );
  const fakeCodex = path.join(dir, 'fake-vision');
  await writeFile(
    fakeCodex,
    '#!/usr/bin/env node\nrequire("node:fs").writeFileSync(process.argv[process.argv.indexOf("--output-last-message")+1], JSON.stringify({summary:"One color changes into another",keywords:["color"],beats:[{start:0,end:2,visual:"Red square"},{start:2,end:4,visual:"Blue square"}]}));',
    { mode: 0o700 }
  );
  const original = process.env.CODEX_BIN;
  process.env.CODEX_BIN = fakeCodex;
  t.after(() => {
    if (original === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = original;
  });
  const result = await analyzeReference({ referencePath: clip, workDir: dir });
  assert.equal(result.mode, 'media');
  assert.equal(result.sampledFrameCount, timelineTimes(4).length);
  const { timeline } = result.evidence;
  assert.equal(timeline.coverageStart, 0);
  assert.ok(timeline.coverageEnd > 3.5);
  assert.ok(timeline.boundaries.some((at) => Math.abs(at - 2) < 0.6));
  assert.ok(timeline.keyframes[0].meanColor.startsWith('#f'));
  assert.ok(
    timeline.keyframes.at(-1).meanColor.endsWith('ff') || timeline.keyframes.at(-1).meanColor.endsWith('fe')
  );
  assert.equal(timelineTimes(1200).length, 180);
  assert.ok(result.frames.length >= 1 && result.frames.length <= 3);
});
