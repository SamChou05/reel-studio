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
    import {accountMemory,planningMemory,memoryEventRows,manageMemory} from './lib/studio/account-memory.mjs';
    import {make,commit} from './lib/studio/store.mjs';
    export default {async fetch(request){try{
      const p=await request.json();let r;
      if(p.action==='seed'){await commit(...p.rows.map(([kind,id,fields])=>make(kind,{id,...fields})));r={ok:true};}
      if(p.action==='apply'){const rows=await memoryEventRows(p.account,p.event);await commit(...rows);r={writes:rows.length};}
      if(p.action==='read')r=await accountMemory(p.account);
      if(p.action==='plan')r=await planningMemory(p.account);
      if(p.action==='manage')r=await manageMemory(p.account,p.change);
      return Response.json(r);
    }catch(e){return Response.json({error:e.message},{status:e.status||500});}}}`,
    },
    external: ['cloudflare:workers'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
  });
  const mf = new Miniflare({
    modules: true,
    script: compiled.outputFiles[0].text,
    compatibilityDate: '2026-05-15',
    d1Databases: ['DB'],
  });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  const sql = await readFile(new URL('../drizzle/0000_tiresome_prodigy.sql', import.meta.url), 'utf8');
  for (const stmt of sql.split('--> statement-breakpoint'))
    await db.prepare(stmt.trim().replace(/;$/, '')).run();
  const origin = (await mf.ready).origin;
  const call = async (p) => {
    const res = await fetch(origin, { method: 'POST', body: JSON.stringify(p) });
    const value = await res.json();
    if (!res.ok) throw Object.assign(Error(value.error || 'fixture failed'), { status: res.status });
    return value;
  };
  await call({
    action: 'seed',
    rows: [
      ['account', 'a', {}],
      ['account', 'b', {}],
      ['draft', 'a1', { accountId: 'a' }],
      ['draft', 'a1-cut', { accountId: 'a', parentId: 'a1' }],
      ['draft', 'a2', { accountId: 'a' }],
      ['draft', 'a3', { accountId: 'a' }],
      ['draft', 'b1', { accountId: 'b' }],
    ],
  });
  return call;
}
test('durable account memory counts independent drafts and supports scoped correction, approval and erasure', async (t) => {
  const call = await fixture(t);
  const apply = (event, account = 'a') => call({ action: 'apply', account, event });
  const view = (account = 'a') => call({ action: 'read', account });
  const plan = (account = 'a') => call({ action: 'plan', account });
  const manage = async (change) =>
    call({ action: 'manage', account: 'a', change: { revision: (await view()).revision, ...change } });
  const edit = (draftId, eventId) => ({
    kind: 'edit',
    draftId,
    eventId,
    before: {
      title: 'Five small ways this graphics processor does parallel arithmetic',
      caption: 'Small parts. #tech #learn',
      trimStart: 0,
      trimEnd: 0,
    },
    after: { title: 'Inside parallel math', caption: 'Small parts.', trimStart: 0.9, trimEnd: 0 },
  });
  await apply(edit('a1', 'edit-one'));
  assert.equal((await plan()).length, 0);
  assert.deepEqual(
    (await view()).entries.map((e) => e.status),
    ['observed', 'observed', 'observed'],
  );
  assert.equal((await apply(edit('a1', 'edit-one'))).writes, 0);
  await apply(edit('a1', 'edit-repeated'));
  await apply(edit('a1-cut', 'edit-another-cut-of-same-draft'));
  assert.ok((await view()).entries.every((e) => e.evidenceCount === 1));
  await apply(edit('a2', 'edit-two'));
  assert.equal((await plan()).length, 3);
  const title = (await view()).entries.find((e) => e.slot === 'copy.title');
  assert.equal(title.evidenceCount, 2);
  assert.deepEqual(title.sourceDraftIds, ['a1', 'a2']);
  assert.deepEqual(await plan('b'), []);
  await assert.rejects(apply(edit('a1', 'wrong-account'), 'b'), { status: 403 });
  const feedback = (draftId, eventId, valueKey, preference, quote, scope = 'account', at = Date.now()) => ({
    eventId,
    draftId,
    kind: 'feedback',
    feedback: quote,
    at,
    suggestions: [{ slot: 'visual.style', valueKey, preference, quote, scope }],
  });
  await apply(
    feedback(
      'a1',
      'try-once',
      'photo',
      'Use photographic images.',
      'Just for this cut, try photographic images.',
    ),
  );
  assert.equal(
    (await plan()).some((e) => e.slot === 'visual.style'),
    false,
  );
  await apply(
    feedback('a1', 'set-default', 'pixel', 'Use pixel art.', 'For this account I prefer pixel art.'),
  );
  assert.equal((await plan()).find((e) => e.slot === 'visual.style').preference, 'Use pixel art.');
  await apply(
    feedback('a2', 'correct-default', 'ink', 'Use ink illustrations.', 'From now on use ink illustrations.'),
  );
  assert.equal((await plan()).find((e) => e.slot === 'visual.style').preference, 'Use ink illustrations.');
  const corrected = (await view()).entries.find((e) => e.preference === 'Use ink illustrations.');
  assert.equal(corrected.previousPreference, 'Use pixel art.');
  await apply(
    feedback(
      'a3',
      'stale-event',
      'photo',
      'Use photographic images.',
      'Always use photographic images.',
      'account',
      1,
    ),
  );
  assert.equal((await plan()).find((e) => e.slot === 'visual.style').preference, 'Use ink illustrations.');
  await manage({ action: 'edit', id: corrected.id, preference: 'Use monochrome ink illustrations.' });
  const manual = (await view()).entries.find((e) => e.id === corrected.id);
  assert.equal(manual.source, 'manual');
  assert.equal(manual.previousPreference, 'Use ink illustrations.');
  const changed = await manage({ action: 'remove', id: manual.id });
  assert.equal(
    changed.entries.some((e) => e.id === manual.id),
    false,
  );
  await apply(
    feedback(
      'a2',
      'cannot-resurrect',
      'ink',
      'Use ink illustrations.',
      'Use ink illustrations just for this one.',
      'draft',
    ),
  );
  assert.equal(
    (await plan()).some((e) => e.slot === 'visual.style'),
    false,
  );
  const observed = (await view()).entries.find((e) => e.preference === 'Use photographic images.');
  await manage({ action: 'confirm', id: observed.id });
  assert.equal((await plan()).find((e) => e.slot === 'visual.style').preference, 'Use photographic images.');
  await manage({ action: 'add', dimension: 'sound', preference: 'Keep the room tone audible.' });
  assert.ok((await plan()).some((e) => e.preference === 'Keep the room tone audible.'));
  await assert.rejects(manage({ revision: 0, action: 'remove', id: observed.id }), { status: 409 });
  const before = (await view()).entries.length;
  await apply({
    kind: 'creation',
    eventId: 'invented',
    draftId: 'a3',
    feedback: 'Make one about CPUs',
    suggestions: [
      {
        slot: 'visual.style',
        preference: 'Use particle graphics.',
        quote: 'Always use particles.',
        scope: 'account',
      },
    ],
  });
  assert.equal((await view()).entries.length, before);
});
