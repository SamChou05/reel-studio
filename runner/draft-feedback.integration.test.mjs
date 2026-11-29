import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

async function fixture(t) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const compiled = await build({
    absWorkingDir: root,
    stdin: {
      resolveDir: root,
      contents: `
   import {newReference} from './lib/studio/library.mjs';
   import {commit,make,list} from './lib/studio/store.mjs';
   export default {async fetch(r){try{const p=await r.json();let ans;
    if(p.a==='in')ans=await newReference(p.data,'imessage');
    if(p.a==='seed'){await commit(...p.rows.map(([k,v])=>make(k,v)));ans={ok:true};}
    if(p.a==='rows')ans=(await list(p.kind)).map(r=>r.data);
    return Response.json(ans);}catch(e){return Response.json({error:e.message},{status:e.status||500});}}}`,
    },
    external: ['cloudflare:workers'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    plugins: [
      {
        name: 'sample',
        setup(b) {
          b.onResolve({ filter: /example-reel\.mp4\?inline$/ }, () => ({
            path: 'sample',
            namespace: 'fixture',
          }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: "export default ''",
            loader: 'js',
          }));
        },
      },
    ],
  });
  const mf = new Miniflare({
    modules: true,
    script: compiled.outputFiles[0].text,
    compatibilityDate: '2026-05-15',
    d1Databases: ['DB'],
    r2Buckets: ['BUCKET'],
  });
  t.after(() => mf.dispose());
  const sql = await readFile(new URL('../drizzle/0000_tiresome_prodigy.sql', import.meta.url), 'utf8');
  const db = await mf.getD1Database('DB');
  for (const st of sql.split('--> statement-breakpoint')) await db.prepare(st.trim().replace(/;$/, '')).run();
  const origin = (await mf.ready).origin;
  async function call(body) {
    const r = await fetch(origin, { method: 'POST', body: JSON.stringify(body) });
    const result = await r.json();
    assert.equal(r.status, 200, result.error);
    return result;
  }
  async function seed(refId, chatId, accountId, versions) {
    const rows = [
      [
        'reference',
        {
          id: refId,
          accountId,
          source: 'imessage',
          chatId,
          status: 'assigned',
          createdAt: Date.now() - 5000,
        },
      ],
    ];
    for (const { id, title, parentId, direction, delivered = true } of versions) {
      const mediaId = id + '.mp4';
      rows.push([
        'draft',
        {
          id,
          title,
          refId,
          accountId,
          parentId,
          direction,
          mediaId,
          plan: { scenes: [{}] },
          status: 'ready',
          createdAt: Date.now() - 4500,
        },
      ]);
      rows.push([
        'job',
        {
          id: 'notice-' + id,
          draftId: id,
          refId,
          expectedMedia: mediaId,
          type: 'notify',
          attempts: delivered ? 1 : 0,
          status: delivered ? 'done' : 'queued',
          createdAt: Date.now() - 3000,
        },
      ]);
    }
    await call({ a: 'seed', rows });
  }
  await call({
    a: 'seed',
    rows: [
      ['account', { id: 'a', name: 'Cutaway Works', handle: 'cutaway' }],
      ['account', { id: 'b', name: 'Another Account', handle: 'other' }],
    ],
  });
  const inbound = (chatId, eventId, note, extra = {}) =>
    call({ a: 'in', data: { chatId, eventId, note, sentAt: new Date().toISOString(), ...extra } });
  const rows = (kind) => call({ a: 'rows', kind });
  return { seed, inbound, rows };
}

test('account-wide feedback learns only from its scoped chat and a named revision retries atomically', async (t) => {
  const { seed, inbound, rows } = await fixture(t);
  await seed('r0', 'owner', 'a', [
    { id: 'g0', direction: 'GPU', title: 'How GPUs share work' },
    { id: 'c0', direction: 'CPU', title: 'How CPUs read a command' },
  ]);
  await seed('foreign', 'other-chat', 'b', [
    { id: 'foreign-d', direction: 'GPU', title: 'Private GPU Secrets' },
  ]);
  const mem = await inbound('owner', 'e1', 'For future videos on this account, keep the pixel look.');
  assert.equal(mem.id, 'r0');
  let jobs = await rows('job');
  assert.equal(jobs.filter((j) => j.type === 'learn').length, 1);
  assert.equal(jobs.filter((j) => j.type === 'render').length, 0);
  assert.equal((await rows('reference')).length, 2);
  const revise = await inbound('owner', 'e2', 'Revise the GPU draft with faster cuts');
  assert.equal(revise.id, 'r0');
  assert.equal((await inbound('owner', 'e2', 'Revise the GPU draft with faster cuts')).duplicate, true);
  let cuts = (await rows('draft')).filter((d) => d.parentId);
  assert.equal(cuts.length, 1);
  assert.equal(cuts[0].parentId, 'g0');
  assert.equal(cuts[0].accountId, 'a');
  const ambiguous = await inbound('owner', 'e3', 'Please revise the draft with a faster opening');
  assert.match(ambiguous.ack.text, /Which draft/);
  assert.ok(!ambiguous.ack.text.includes('Private'));
  await inbound('owner', 'e4', 'CPU');
  cuts = (await rows('draft')).filter((d) => d.parentId);
  assert.equal(cuts.length, 2);
  assert.ok(cuts.find((d) => d.parentId === 'c0' && d.revisionDirection.includes('faster opening')));
  assert.equal((await rows('reference')).length, 2);
  jobs = await rows('job');
  assert.equal(jobs.filter((j) => j.type === 'render').length, 2);
});

test('one delivered family is selectable; unavailable, foreign or wrong named drafts never receive feedback', async (t) => {
  const { seed, inbound, rows } = await fixture(t);
  await seed('single', 'chat-a', 'a', [
    { id: 'cpu', direction: 'CPU', title: 'Trace one CPU instruction' },
    { id: 'unready', direction: 'GPU', title: 'Undelivered GPU features', delivered: false },
  ]);
  await seed('private', 'chat-b', 'b', [{ id: 'unrelated', direction: 'GPU', title: 'How GPU lanes work' }]);
  const no = await inbound('chat-a', 'missing', 'Revise the GPU draft with a faster opening.');
  assert.match(no.ack.text, /could not match/);
  const noAccount = await inbound(
    'chat-a',
    'wrong-handle',
    'Revise the last draft for @nobody with faster cuts.',
  );
  assert.match(noAccount.ack.text, /could not match/);
  let cuts = (await rows('draft')).filter((d) => d.parentId);
  assert.equal(cuts.length, 0);
  await inbound('chat-a', 'explicit', 'Recut this draft with faster music.');
  cuts = (await rows('draft')).filter((d) => d.parentId);
  assert.equal(cuts[0].parentId, 'cpu');
  const next = await inbound('chat-a', 'novel', 'Make a new clip about a waterfall');
  assert.notEqual(next.id, 'single');
  const appended = await inbound('chat-a', 'directions', 'Use a faster, playful opening.');
  assert.equal(appended.id, next.id);
});
