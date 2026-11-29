import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { artBrief } from './art-brief.mjs';
import { observedLandmarks } from './art-landmarks.mjs';
import { loadArtDirection, prepareDraftArt } from './art-direction.mjs';
import { generateArtSheet } from './art-generation.mjs';

const plan = {
  title: 'How GPUs share the work',
  format: 'pixel-explainer',
  diagram: 'gpu-parallel-lanes',
  handle: '@cutawayworks',
  formatMapping: {
    sourceStyle: 'Editorial technical pixel poster',
    sourcePalette: 'Navy, copper and cream.',
  },
  scenes: [
    { headline: 'Open the case' },
    { headline: 'Look inside the chip' },
    { headline: 'Run four lanes' },
    { headline: 'Draw a frame' },
  ],
};

function sheet() {
  const c = createCanvas(800, 800);
  const ctx = c.getContext('2d');
  ['#ff0000', '#0000ff', '#00ff00', '#ffffff'].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect((i % 2) * 400, Math.floor(i / 2) * 400, 400, 400);
  });
  return c.toBuffer('image/png');
}

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'reel-art-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('the runner pins authentic PNG pixels on the first render, reuses them on edits, and isolates different art briefs', async (t) => {
  const stateDir = await temp(t);
  let calls = 0;
  const generate = async (prompt) => {
    calls++;
    assert.match(prompt, /three-fan GPU/);
    return { bytes: sheet(), anchors: { establish: { fans: [{ x: 0.3, y: 0.5 }] } } };
  };
  const args = { plan, draftId: 'first-draft', workDir: stateDir };
  const options = { stateDir, generate };
  const [first, duplicate, revision] = await Promise.all([
    prepareDraftArt(args, options),
    prepareDraftArt(args, options),
    prepareDraftArt({ ...args, draftId: 'sibling' }, options),
  ]);
  assert.deepEqual(first, duplicate);
  assert.deepEqual(first, revision);
  assert.equal(calls, 1);
  assert.ok(JSON.stringify(first).length < 1500);
  const asset = join(stateDir, 'art', first.imageDigest + '.png');
  assert.equal((await stat(asset)).mode & 0o777, 0o600);
  assert.equal((await stat(join(stateDir, 'art'))).mode & 0o777, 0o700);
  const edited = { ...plan, title: 'Edited overlay', scenes: [{ headline: 'Trimmed shot' }] };
  assert.deepEqual(await prepareDraftArt({ ...args, plan: edited }, options), first);
  assert.deepEqual(
    await prepareDraftArt({ plan: { ...plan, artDirection: first }, draftId: 'replacement' }, options),
    first,
  );
  assert.equal(calls, 1);
  const art = await loadArtDirection({ ...plan, artDirection: first }, null, { stateDir });
  assert.deepEqual(
    art.plates.map((p) => p.role),
    ['establish', 'cutaway', 'mechanism', 'payoff'],
  );
  assert.equal(art.plates[0].anchors.fans[0].x, 0.3);
  assert.deepEqual(
    art.plates.map((p) => Array.from(p.image.getContext('2d').getImageData(100, 100, 1, 1).data)),
    [
      [255, 0, 0, 255],
      [0, 0, 255, 255],
      [0, 255, 0, 255],
      [255, 255, 255, 255],
    ],
  );
  const alternate = {
    ...plan,
    formatMapping: { ...plan.formatMapping, sourcePalette: 'Neutral charcoal and warm paper' },
  };
  const other = await prepareDraftArt({ plan: alternate, draftId: 'third' }, { stateDir, generate });
  assert.notEqual(first.key, other.key);
  assert.equal(calls, 2);
  await rm(asset);
  await assert.rejects(prepareDraftArt(args, options), /Restore the worker’s art cache/);
  assert.equal(calls, 2);
});

test('failed or unusable generations may be retried, while reading a legacy draft is harmless', async (t) => {
  const stateDir = await temp(t);
  assert.equal(await loadArtDirection(plan, null, { stateDir }), null);
  const args = { plan, draftId: 'retry-first' };
  let calls = 0;
  const generate = async () => ({ bytes: ++calls === 1 ? Buffer.from('not a PNG') : sheet() });
  await assert.rejects(prepareDraftArt(args, { stateDir, generate }), /high-resolution PNG/);
  const item = await prepareDraftArt(args, { stateDir, generate });
  assert.equal(calls, 2);
  assert.equal(item.provider, 'ChatGPT image generation');
  await assert.rejects(
    loadArtDirection({ ...plan, artDirection: { ...item, imageDigest: '../secret' } }, null, { stateDir }),
    /manifest is invalid/,
  );
});

test('recorded subject and reference style direct ordinary account artwork', () => {
  const generic = {
    ...plan,
    diagram: 'original',
    title: 'How the iris contracts',
    scenes: [
      { headline: 'Inspect the iris', adaptation: 'See the aperture turn inside the lens' },
      { headline: 'Watch blades overlap', detail: 'Increase the light' },
    ],
  };
  const brief = artBrief(generic);
  assert.match(brief.prompt, /How the iris contracts/);
  assert.match(brief.prompt, /aperture turn inside/);
  assert.match(brief.prompt, /Navy, copper and cream/);
  assert.doesNotMatch(brief.prompt, /three-fan GPU/);
});

test('Codex image generation requires ChatGPT login, ignores proposed paths and reads exactly its own generated file', async (t) => {
  const dir = await temp(t);
  const thread = '10123456-1234-1234-1234-123456789abc';
  const filename = 'exec-trusted.png';
  await mkdir(join(dir, thread));
  await writeFile(join(dir, thread, filename), sheet());
  await assert.rejects(
    generateArtSheet('hello', dir, {
      run: async () => ({ code: 0, stdout: 'Logged in using an API key', stderr: '' }),
      outputDirectory: dir,
    }),
    /Sign in to Codex using ChatGPT/,
  );
  const calls = [];
  const run = async (_binary, args, { env }) => {
    calls.push(args);
    assert.equal(env.OPENAI_API_KEY, undefined);
    assert.equal(env.LINQ_API_KEY, undefined);
    return args[0] === 'login'
      ? { code: 0, stdout: 'Logged in using ChatGPT', stderr: '' }
      : {
          code: 0,
          stderr: '',
          stdout:
            JSON.stringify({ type: 'thread.started', thread_id: thread }) +
            '\n' +
            JSON.stringify({ type: 'item.completed', item: { text: '/incorrect/model/supplied/path.png' } }),
        };
  };
  const generated = await generateArtSheet('hello', dir, { run, outputDirectory: dir });
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes('image_generation'));
  assert.ok(calls[1].includes('read-only'));
  assert.deepEqual(generated.bytes, await readFile(join(dir, thread, filename)));
  assert.deepEqual(generated.origin, { thread, filename });
});

test('unobserved or malformed landmarks cannot create fabricated animation anchors', () => {
  assert.equal(observedLandmarks('/some/model/path.png'), null);
  assert.equal(observedLandmarks('{"mechanism":{"lanes":[{"y":-1}]}}'), null);
  const observed = observedLandmarks(
    JSON.stringify({
      establish: {
        focus: { x: 0.3, y: 0.5 },
        fans: [
          { x: 0.3, y: 0.5, rx: 0.08, ry: 0.06 },
          { x: 500, y: 600, rx: 26, ry: 44 },
        ],
      },
      cutaway: { cooler: { x: 0.5, y: 0.2 }, die: { x: 0.4, y: 0.72 }, memory: { x: -1, y: 0 } },
      mechanism: {
        lanes: [
          { y: 0.7, inX: 0.2, midX: 0.5, outX: 0.8 },
          { y: 0.3, inX: 0.25, midX: 0.51, outX: 0.82 },
          { y: 0.4, inX: 0.9, midX: 0.5, outX: 0.1 },
        ],
      },
    }),
  );
  assert.equal(observed.establish.fans.length, 1);
  assert.equal(observed.cutaway.layers, true);
  assert.equal(observed.cutaway.memory, undefined);
  assert.deepEqual(
    observed.mechanism.lanes.map((l) => l.y),
    [0.3, 0.7],
  );
  assert.deepEqual(observed.payoff, {});
});

test('each panel can register visible labels and directed paths without accepting out-of-range points', () => {
  const data = observedLandmarks(
    JSON.stringify({
      mechanism: {
        callouts: [
          { label: 'ALU', x: 0.45, y: 0.55 },
          { label: '', x: 0.4, y: 0.4 },
          { label: 'out of bounds', x: -1, y: 0.5 },
          { label: '<unknown>', x: 0.4, y: 0.4 },
        ],
        paths: [
          { from: { x: 0.6, y: 0.4 }, to: { x: 0.75, y: 0.4 } },
          { from: { x: 0.1, y: 0.2 }, to: { x: 0.11, y: 0.21 } },
          { from: { x: 1.2, y: 0.2 }, to: { x: 0.5, y: 0.7 } },
        ],
      },
    }),
  );
  assert.deepEqual(data.mechanism.callouts, [{ label: 'ALU', x: 0.45, y: 0.55 }]);
  assert.deepEqual(data.mechanism.paths, [{ from: { x: 0.6, y: 0.4 }, to: { x: 0.75, y: 0.4 } }]);
});
