import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { createStudio } from './http.mjs';

async function startStudio(t) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const compiled = await build({
    stdin: {
      resolveDir: root,
      contents: "import {handle} from './lib/studio/api.mjs'; export default {fetch: handle};",
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    external: ['cloudflare:workers'],
    loader: { '.mp4': 'dataurl' },
  });
  const server = new Miniflare({
    modules: true,
    script: compiled.outputFiles[0].text,
    compatibilityDate: '2026-05-15',
    d1Databases: ['DB'],
    r2Buckets: ['BUCKET'],
    bindings: { REEL_LOCAL_DEV: '1' },
  });
  t.after(() => server.dispose());
  const db = await server.getD1Database('DB');
  const migration = await readFile(
    new URL('../drizzle/0000_tiresome_prodigy.sql', import.meta.url),
    'utf8',
  );
  for (const statement of migration.split('--> statement-breakpoint')) {
    await db.prepare(statement.trim().replace(/;$/, '')).run();
  }
  const { origin } = await server.ready;
  async function owner(path, body) {
    const init =
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          };
    const response = await fetch(origin + '/api/' + path, init);
    const result = await response.json();
    assert.ok(response.ok, path + ': ' + (result.error || response.status));
    return result;
  }
  const { token } = await owner('pair', {});
  const config = { REEL_STUDIO_URL: origin, REEL_RUNNER_TOKEN: token };
  return { owner, worker: createStudio(config), secondWorker: createStudio(config) };
}

test('learning from a creation brief and a recut reaches later renders only for that account', async (t) => {
  const { owner, worker, secondWorker } = await startStudio(t);
  const first = (
    await owner('accounts', { name: 'Machines', about: 'Machine explainers', platform: 'instagram' })
  ).id;
  const second = (
    await owner('accounts', { name: 'Night Sky', about: 'Astronomy', platform: 'instagram' })
  ).id;
  const claim = async (client = worker, accountLearning = true) =>
    (await client.post('/api/worker/claim', { accountLearning })).job;
  const video = await readFile(new URL('../public/example-reel.mp4', import.meta.url));
  const plan = JSON.parse(
    await readFile(new URL('../lib/studio/example-plan.json', import.meta.url), 'utf8'),
  );
  async function finishRender(client, job) {
    const { mediaId } = await client.upload(job, video);
    await client.action(job, 'finish', {
      mediaId,
      plan,
      duration: plan.duration,
      sourceDuration: plan.duration,
    });
  }
  async function analyze(accountId, note) {
    const ref = await owner('references', { accountId, note });
    const job = await claim();
    assert.equal(job.type, 'analyze');
    assert.equal(job.ref.id, ref.id);
    await worker.action(job, 'finish', { analysis: { summary: note, mode: 'brief', keywords: [] } });
  }
  const quote = 'For this account I prefer blocky pixel art.';
  await analyze(first, 'Explain a pump. ' + quote);
  const learning = await claim();
  assert.equal(learning.type, 'learn');
  assert.equal(learning.account.id, first);
  assert.equal(learning.learning.kind, 'creation');
  assert.ok(learning.learning.feedback.includes(quote));
  assert.deepEqual(learning.memory, []);
  assert.equal(
    await claim(secondWorker),
    null,
    'The sibling render must wait for the active learning lease',
  );
  const style = {
    slot: 'visual.style',
    valueKey: 'pixel',
    preference: 'Use blocky pixel art.',
    scope: 'account',
    quote,
  };
  await worker.action(learning, 'finish', { suggestions: [style] });
  const render = await claim(secondWorker);
  assert.equal(render.type, 'render');
  assert.equal(render.draft.id, learning.draft.id);
  assert.deepEqual(
    render.memory.map((e) => e.preference),
    [style.preference],
  );
  await finishRender(secondWorker, render);

  const draft = (await owner('studio')).drafts.find((item) => item.id === render.draft.id);
  assert.equal(draft.status, 'ready');
  const direction = 'For this account, always use short opening titles.';
  const cut = await owner('drafts/' + draft.id + '/cut', {
    direction,
    revision: draft.revision,
    requestId: crypto.randomUUID(),
  });
  const revision = await claim();
  assert.equal(revision.type, 'learn');
  assert.equal(revision.draft.id, cut.id);
  assert.equal(revision.draft.parentId, draft.id);
  assert.equal(revision.learning.kind, 'feedback');
  assert.equal(revision.learning.feedback, direction);
  assert.deepEqual(
    revision.memory.map((e) => e.preference),
    [style.preference],
  );
  const copy = {
    slot: 'copy.title',
    valueKey: 'concise',
    preference: 'Use short opening titles.',
    scope: 'account',
    quote: direction,
  };
  await worker.action(revision, 'finish', { suggestions: [copy] });
  const recut = await claim();
  assert.equal(recut.type, 'render');
  assert.equal(recut.draft.id, cut.id);
  assert.deepEqual(
    new Set(recut.memory.map((e) => e.preference)),
    new Set([style.preference, copy.preference]),
  );
  await finishRender(worker, recut);

  await analyze(first, 'Explain a flywheel.');
  const newBrief = await claim();
  assert.equal(newBrief.type, 'learn');
  assert.notEqual(newBrief.ref.id, render.ref.id);
  await worker.action(newBrief, 'finish', { suggestions: [] });
  const later = await claim();
  assert.equal(later.type, 'render');
  assert.equal(later.ref.id, newBrief.ref.id);
  assert.equal(later.account.id, first);
  assert.deepEqual(
    new Set(later.memory.map((e) => e.preference)),
    new Set([style.preference, copy.preference]),
  );
  await finishRender(worker, later);

  await analyze(second, 'Explain lunar craters.');
  const otherRender = await claim(secondWorker, false);
  assert.equal(
    otherRender.type,
    'render',
    'A legacy worker can render but cannot consume learning jobs',
  );
  assert.equal(otherRender.account.id, second);
  assert.deepEqual(otherRender.memory, []);
  assert.equal(await claim(secondWorker, false), null);
  const otherLearning = await claim();
  assert.equal(otherLearning.type, 'learn');
  assert.equal(otherLearning.account.id, second);
  assert.deepEqual(otherLearning.memory, []);
  await worker.action(otherLearning, 'finish', { suggestions: [] });
  await finishRender(secondWorker, otherRender);
  assert.equal(await claim(), null);
  assert.deepEqual((await owner('accounts/' + second + '/memory')).entries, []);
});
