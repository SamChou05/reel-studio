import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createHmac, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { createStudio } from './http.mjs';
import { listenForMessages } from './linq.mjs';

test('signed intake reaches isolated D1 and R2 with replay protection and immutable publishing approvals', async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const video = await readFile(new URL('../public/example-reel.mp4', import.meta.url));
  const compiled = await build({
    absWorkingDir: root,
    stdin: {
      contents: "import {handle} from './lib/studio/api.mjs';export default {fetch:handle}",
      resolveDir: root,
    },
    external: ['cloudflare:workers'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    plugins: [
      {
        name: 'example-film',
        setup(b) {
          b.onResolve({ filter: /example-reel\.mp4\?inline$/ }, () => ({
            path: 'example',
            namespace: 'fixture',
          }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: "export default 'data:video/mp4;base64," + video.toString('base64') + "'",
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
    bindings: { REEL_LOCAL_DEV: '1', REEL_RUNNER_SECRET: 'initial-fixture' },
  });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  const migration = await readFile(new URL('../drizzle/0000_tiresome_prodigy.sql', import.meta.url), 'utf8');
  for (const statement of migration.split('--> statement-breakpoint'))
    await db.prepare(statement.trim().replace(/;$/, '')).run();
  const origin = (await mf.ready).origin;
  const site = (path, init) => fetch(origin + '/api/' + path, init);
  async function post(path, body, method = 'POST') {
    return site(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  const pair = await post('pair', {});
  assert.equal(pair.status, 200);
  const { token } = await pair.json();
  const studio = createStudio({ REEL_STUDIO_URL: origin, REEL_RUNNER_TOKEN: token });
  async function library() {
    return (await site('studio')).json();
  }
  const rejected = await site('worker/claim', {
    method: 'POST',
    headers: { authorization: 'Bearer initial-fixture' },
    body: '{}',
  });
  assert.equal(rejected.status, 401);
  const { id: acct } = await (
    await post('accounts', {
      name: 'Orbit',
      about: 'Night sky',
      handle: 'orbit',
      platform: 'instagram',
      externalId: '12345',
    })
  ).json();
  const reports = {
    messaging: true,
    renderHost: 'mac',
    messagingLine: '+15550012345',
    publishingAccounts: [{ platform: 'instagram', handle: 'orbit', externalId: '12345' }],
    instagramConnectUrl: 'https://runner.example/connect/instagram',
  };
  await studio.post('/api/worker/claim', reports);
  let publicWorker = (await library()).worker;
  assert.equal(publicWorker.messagingLine, '+15550012345');
  assert.equal(publicWorker.renderHost, 'mac');
  await db
    .prepare("UPDATE studio_records SET value=json_set(value,'$.seen',1) WHERE id='worker-connection'")
    .run();
  publicWorker = (await library()).worker;
  assert.equal(publicWorker.online, false);
  assert.equal(publicWorker.messagingLine, null);
  await studio.post('/api/worker/claim', { ...reports, messagingLine: '555012345', renderHost: 'invalid' });
  publicWorker = (await library()).worker;
  assert.equal(publicWorker.messagingLine, null);
  assert.equal(publicWorker.renderHost, null);
  await studio.post('/api/worker/claim', { ...reports, renderHost: 'server' });
  assert.equal((await library()).worker.renderHost, 'server');
  assert.equal((await library()).accounts[0].canPublish, true);
  await studio.post('/api/worker/claim', {
    ...reports,
    publishingAccounts: [{ platform: 'instagram', handle: 'orbit', externalId: '9999' }],
  });
  assert.equal((await library()).accounts[0].canPublish, false);
  const signing = randomBytes(32);
  const webhook = listenForMessages({
    env: {
      RUNNER_PORT: '0',
      LINQ_WEBHOOK_SECRET: 'whsec_' + signing.toString('base64'),
      LINQ_ALLOWED_SENDERS: '+15550000000',
    },
    studio,
    linq: { download: async () => video },
  });
  await once(webhook, 'listening');
  t.after(() => new Promise((resolve) => webhook.close(resolve)));
  const receiver = 'http://127.0.0.1:' + webhook.address().port + '/webhooks/linq';
  async function inbound(id, parts, valid = true) {
    const raw = JSON.stringify({
      api_version: 'v3',
      event_type: 'message.received',
      data: {
        id,
        direction: 'inbound',
        chat: { id: 'chat', is_group: false },
        sender_handle: { handle: '+15550000000' },
        parts,
      },
    });
    const stamp = String(Math.floor(Date.now() / 1000)),
      signed = createHmac('sha256', signing)
        .update(id + '.' + stamp + '.' + raw)
        .digest('base64');
    return fetch(receiver, {
      method: 'POST',
      body: raw,
      headers: {
        'webhook-id': id,
        'webhook-timestamp': stamp,
        'webhook-signature': 'v1,' + (valid ? signed : 'invalid'),
      },
    });
  }
  const bad = await inbound('bad', [null, { type: 'media', mime_type: 'image/heic', id: 'photo' }]);
  assert.equal(bad.status, 204);
  let state = await library();
  assert.equal(state.references.length, 1);
  assert.equal(state.references[0].status, 'needs_source');
  const id = state.references[0].id;
  const attachment = [
    { type: 'media', id: 'video', mime_type: 'application/octet-stream', filename: 'recording' },
    { type: 'text', value: 'Adapt for @orbit' },
  ];
  assert.equal((await inbound('source', attachment, false)).status, 401);
  assert.equal((await inbound('source', attachment)).status, 204);
  assert.equal((await inbound('source', attachment)).status, 204);
  state = await library();
  assert.equal(state.references.length, 1);
  assert.equal(state.references[0].id, id);
  assert.equal(state.references[0].accountId, acct);
  const receipt = await site('media/' + state.references[0].attachmentId);
  assert.equal(receipt.headers.get('content-type'), 'video/mp4');
  assert.deepEqual(Buffer.from(await receipt.arrayBuffer()), video);
  const missing = await site('media/missing.mp4');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'Video not found.');
  const invalid = await post('worker/inbound', { file: { size: 5 } });
  assert.equal(invalid.status, 403);
  const privateMalformed = await site('worker/inbound', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'multipart/form-data' },
    body: 'broken',
  });
  assert.equal(privateMalformed.status, 400);

  // Ignore the queued conversational response to inspect the analysis job.
  const runner = { ...reports, messaging: false };
  // Five older posts have an approved destination unavailable on this worker.
  // They must stay queued while a later analysis AND render are claimed.
  const insert = db.prepare(
    'INSERT INTO studio_records (id,kind,state,version,updated,value) VALUES(?,?,?,1,1,?)',
  );
  const blocked = [];
  for (let i = 0; i < 5; i++) {
    const draftId = 'offline-draft-' + i,
      jobId = 'offline-post-' + i;
    blocked.push(
      insert.bind(
        draftId,
        'draft',
        'publishing',
        JSON.stringify({ id: draftId, refId: id, accountId: acct, status: 'publishing' }),
      ),
    );
    blocked.push(
      insert.bind(
        jobId,
        'job',
        'queued',
        JSON.stringify({
          id: jobId,
          type: 'publish',
          refId: id,
          draftId,
          status: 'queued',
          attempts: 0,
          publishTarget: { platform: 'instagram', handle: 'offline', externalId: '4567' },
        }),
      ),
    );
  }
  await db.batch(blocked);
  const analysis = (await studio.post('/api/worker/claim', runner)).job;
  assert.equal((await library()).worker.messagingLine, null);
  assert.equal(analysis.type, 'analyze');
  assert.equal(analysis.account.id, acct);
  await db
    .prepare("UPDATE studio_records SET value=json_set(value,'$.seen',1) WHERE id='worker-connection'")
    .run();
  assert.equal((await library()).worker.online, false);
  await studio.action(analysis, 'heartbeat');
  assert.equal((await library()).worker.online, true);
  await studio.action(analysis, 'finish', {
    analysis: { summary: 'Test creative', mode: 'media', sourceAvailable: true, keywords: ['sky'] },
  });
  const render = (await studio.post('/api/worker/claim', runner)).job;
  assert.equal(render.type, 'render');
  assert.equal(
    await db
      .prepare("SELECT COUNT(*) AS n FROM studio_records WHERE id LIKE 'offline-post-%' AND state='queued'")
      .first('n'),
    5,
  );
  const { mediaId } = await studio.upload(render, video);
  await studio.action(render, 'finish', {
    mediaId,
    duration: 9,
    sourceDuration: 9,
    plan: { title: 'Test', caption: 'Review', duration: 9, scenes: [{ headline: 'Hello' }] },
  });
  state = await library();
  const draft = state.drafts[0];
  assert.equal(draft.canEdit, true);
  assert.equal(draft.canRetryPublish, false);
  assert.equal(
    (await post('drafts/' + draft.id + '/publish', { revision: draft.revision, targetHandle: 'other' }))
      .status,
    409,
  );
  assert.equal(
    (
      await post('drafts/' + draft.id + '/publish', {
        revision: draft.revision,
        targetHandle: 'orbit',
        targetId: '12345',
      })
    ).status,
    200,
  );
  assert.equal((await post('accounts/' + acct, { handle: 'renamed' }, 'PATCH')).status, 200);
  const publish = (await studio.post('/api/worker/claim', runner)).job;
  assert.equal(publish.account.handle, 'orbit');
  assert.equal(publish.account.externalId, '12345');
  await studio.action(publish, 'finish', { error: 'Uncertain provider reply', uncertain: true });
  state = await library();
  assert.equal(state.drafts[0].canEdit, false);
  assert.equal(state.drafts[0].canRetryPublish, false);
  assert.equal(
    (await post('drafts/' + draft.id + '/publish', { revision: state.drafts[0].revision })).status,
    409,
  );
  // The Reel and its intended destination can arrive as separate iMessage bubbles.
  const before = (await library()).references.length;
  const link = [{ type: 'link', value: 'https://www.instagram.com/reel/fixture/' }];
  assert.equal((await inbound('reel-first', link)).status, 204);
  assert.equal((await inbound('account-second', [{ type: 'text', value: 'for @renamed' }])).status, 204);
  let refs = (await library()).references;
  assert.equal(refs.length, before + 1);
  assert.equal(refs.find((r) => r.url === link[0].value).accountId, acct);
  assert.equal((await inbound('account-first', [{ type: 'text', value: '@renamed' }])).status, 204);
  const later = [{ type: 'link', value: 'https://www.instagram.com/reel/later/' }];
  assert.equal((await inbound('reel-second', later)).status, 204);
  refs = (await library()).references;
  assert.equal(refs.length, before + 2);
  assert.equal(refs.find((r) => r.url === later[0].value).accountId, acct);
  assert.equal((await post('pair', {})).status, 200);
  assert.equal((await library()).worker.online, false);
  await assert.rejects(studio.post('/api/worker/claim', reports), (e) => e.status === 401);
});
