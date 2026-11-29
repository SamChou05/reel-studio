import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSourceBoards, rememberSourceBoards } from './storyboard-cache.mjs';
import { planDraft } from './planner.mjs';

test('reference boards survive a new render and remain bound to the source identity', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-reference-boards-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const ref = { id: 'ref-a', url: 'https://www.instagram.com/reel/example/', attachmentId: null };
  const filename = join(dir, 'input.jpg');
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  await writeFile(filename, bytes);
  await rememberSourceBoards(ref, [filename], dir);
  await rm(filename);
  const [restored] = await readSourceBoards(ref, dir, dir);
  assert.deepEqual(await readFile(restored), bytes);
  assert.deepEqual(await readSourceBoards({ ...ref, attachmentId: 'replacement' }, dir, dir), []);
  assert.deepEqual(await readSourceBoards({ ...ref, id: 'other' }, dir, dir), []);
});

test('a recut gives the planner the original stills and the actual prior export in distinct roles', async () => {
  const frames = ['ref-1.jpg', 'ref-2.jpg', 'ref-3.jpg'];
  const probe = new Error('image inspection completed');
  await assert.rejects(
    planDraft({
      account: { name: 'Machine in Pixels', about: 'Pixel art cutaways' },
      note: 'Adapt to GPUs',
      direction: 'GPUs',
      revisionDirection: 'Show the real machine in the room.',
      reference: { usable: true, frames, mode: 'media', summary: 'A workshop', keywords: ['machine'] },
      previousCut: { title: 'Earlier GPU', duration: 20, scenes: [] },
      previousBoard: 'earlier-export.jpg',
      ask: async (instruction, schema, images) => {
        assert.deepEqual(images, [...frames, 'earlier-export.jpg']);
        assert.match(instruction, /LAST image is a 3-by-3 board from the actual previous output/);
        assert.match(instruction, /original reference occupies the first 3 image\(s\)/);
        assert.ok(schema.properties.visualTreatment.enum.includes('machine-cutaway'));
        throw probe;
      },
    }),
    (error) => error === probe
  );
});
