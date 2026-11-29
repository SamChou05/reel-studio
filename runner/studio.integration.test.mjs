import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createHmac, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { createStudio } from './http.mjs';
import { listenForMessages } from './linq.mjs';

async function afterQuietWindow(db, refId) {
  // Advance only the durable deadline in this isolated D1 fixture.
  await db
    .prepare(
      "UPDATE studio_records SET value=json_set(value,'$.notBefore',0) WHERE kind='job' AND state='queued' AND json_extract(value,'$.type')='analyze' AND json_extract(value,'$.refId')=?",
    )
    .bind(refId)
    .run();
}

async function fixture(t) {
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
  const migration = await readFile(
    new URL('../drizzle/0000_tiresome_prodigy.sql', import.meta.url),
    'utf8',
  );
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
  return { db, site, post, studio, library, token, video };
}

test('Instagram publishing enforces three seconds while shorter cuts remain editable and downloadable', async (t) => {
  const { db, site, post, studio, library } = await fixture(t);
  await post('example', {});
  await studio.post('/api/worker/claim', {
    publishingAccounts: [{ platform: 'instagram', handle: 'coffeecounter', externalId: '12345' }],
  });
  const template = JSON.parse(
    await db.prepare("SELECT value FROM studio_records WHERE id='draft_example'").first('value'),
  );
  const cases = [
    { id: 'under', duration: 2.999, sourceDuration: 10 },
    { id: 'retry', duration: 2, status: 'publish_failed' },
    { id: 'boundary', duration: 3, sourceDuration: 3, trimStart: 1 },
    { id: 'legacy', duration: null, sourceDuration: '6', trimStart: 2, trimEnd: 1 },
    { id: 'trimmed', duration: null, sourceDuration: 6, trimStart: 2, trimEnd: 2 },
    { id: 'plan', duration: null, sourceDuration: null, plan: { duration: 4 }, trimStart: 1 },
    { id: 'unknown', duration: null, sourceDuration: null, plan: {} },
  ];
  for (const fields of cases) {
    const draft = { ...template, ...fields };
    await db
      .prepare("INSERT INTO studio_records(id,kind,state,version,updated,value) VALUES(?,'draft',?,1,?,?)")
      .bind(draft.id, draft.status, Date.now(), JSON.stringify(draft))
      .run();
  }
  const snapshot = await library();
  const editor = await build({
    entryPoints: [fileURLToPath(new URL('../app/components/draft-editor.tsx', import.meta.url))],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    packages: 'external',
    jsx: 'automatic',
  });
  const component = { exports: {} };
  runInNewContext(editor.outputFiles[0].text, { module: component, require: createRequire(import.meta.url) });
  const account = snapshot.accounts.find((a) => a.id === template.accountId);
  assert.equal(account.canPublish, true);
  for (const { id } of cases) {
    const draft = snapshot.drafts.find((d) => d.id === id);
    const issue = ['under', 'retry', 'trimmed', 'unknown'].includes(id);
    const html = renderToStaticMarkup(
      createElement(component.exports.DraftEditor, { draft, account, worker: snapshot.worker, busy: false }),
    );
    assert.equal(/<button[^>]*disabled[^>]*>Review post/.test(html), issue, id);
    assert.match(html, /download="/);
    assert.match(html, /Save edits/);
    const published = await post('drafts/' + id + '/publish', { revision: 1, duration: 60 });
    assert.equal(published.status, issue ? 409 : 200, id);
    if (issue) {
      assert.match(
        draft.instagramPublishIssue,
        id === 'unknown' ? /duration is unavailable/ : /at least 3 seconds/,
      );
      assert.ok(html.includes(draft.instagramPublishIssue));
      assert.equal((await published.json()).error, draft.instagramPublishIssue);
    }
    const jobs = await db
      .prepare("SELECT count(*) AS n FROM studio_records WHERE kind='job' AND json_extract(value,'$.type')='publish' AND json_extract(value,'$.draftId')=?")
      .bind(id)
      .first('n');
    assert.equal(jobs, issue ? 0 : 1, id);
  }
  const patched = await post(
    'drafts/under',
    { revision: 1, caption: 'Edited short cut', trimStart: 4, trimEnd: 4 },
    'PATCH',
  );
  assert.equal(patched.status, 200);
  const downloaded = await site('media/' + template.mediaId);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get('content-type'), 'video/mp4');
});

test('signed intake reaches isolated D1 and R2 with replay protection and immutable publishing approvals', async (t) => {
  const { db, site, post, studio, library, token, video } = await fixture(t);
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
  await studio.post('/api/worker/claim', {
    ...reports,
    messagingLine: '555012345',
    renderHost: 'invalid',
  });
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
  assert.equal((await studio.post('/api/worker/claim', runner)).job, null);
  await afterQuietWindow(db, id);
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
      .prepare(
        "SELECT COUNT(*) AS n FROM studio_records WHERE id LIKE 'offline-post-%' AND state='queued'",
      )
      .first('n'),
    5,
  );
  const { mediaId } = await studio.upload(render, video);
  await studio.action(render, 'finish', {
    mediaId,
    duration: 9,
    sourceDuration: 9,
    plan: {
      title: 'Test',
      editorCues: {
        fps: 24,
        duration: 9,
        cues: [{ frame: 24, label: 'Cooler released', privatePath: '/tmp/fixture' }],
      },
      caption: 'Review',
      duration: 9,
      scenes: [{ headline: 'Hello' }],
      formatMapping: {
        storyPrinciple: 'The cutaway reveals the hidden mechanism.',
        mappedBeats: [
          {
            sourceStart: 0,
            sourceEnd: 2,
            role: 'hook',
            adaptation: 'Open with the CPU package.',
            privatePath: '/tmp/example',
          },
        ],
      },
    },
  });
  state = await library();
  const draft = state.drafts[0];
  assert.equal(draft.canEdit, true);
  assert.deepEqual(draft.soundMarks, [{ at: 1, label: 'Cooler released' }]);
  assert.deepEqual(draft.formatMapping.mappedBeats, [
    { sourceStart: 0, sourceEnd: 2, role: 'hook', adaptation: 'Open with the CPU package.' },
  ]);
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

test('text confirms one recommendation atomically and keeps the demo out of automatic routing', async (t) => {
  const { db, post, studio, library } = await fixture(t);
  await post('example', {});
  const { id: accountId } = await (
    await post('accounts', {
      platform: 'instagram',
      name: 'Gear Bench',
      handle: 'gearbench',
      about: 'Industrial machinery and mechanical engineering',
      tone: 'Concise',
    })
  ).json();
  const existing = { accountId, reason: 'The machine teardown fits Gear Bench.' };
  const candidate = {
    accountId: null,
    name: 'Three Lines',
    handle: 'threelines',
    platform: 'instagram',
    tone: 'Plainspoken',
    about: 'Short visual math lessons',
    reason: 'This is a math lesson.',
  };
  async function send(eventId, chatId, note, link = false) {
    return studio.post('/api/worker/inbound', {
      eventId,
      chatId,
      note,
      url: link ? 'https://www.instagram.com/reel/' + eventId + '/' : '',
    });
  }
  const claim = async () =>
    (await studio.post('/api/worker/claim', { messaging: false, publishingAccounts: [] })).job;
  async function suggest(id, suggestion) {
    await afterQuietWindow(db, id);
    const job = await claim();
    assert.equal(job.ref.id, id);
    assert.equal(job.type, 'analyze');
    assert.ok(job.accounts.every((account) => account.id !== 'acct_example'));
    assert.ok(job.accounts.some((account) => account.id === accountId));
    await studio.action(job, 'finish', {
      analysis: {
        mode: 'brief',
        summary: 'An office coffee machine gives a deadpan comedy interview.',
        sourceAvailable: false,
        keywords: ['coffee', 'comedy'],
      },
      suggestion,
    });
    return (await library()).references.find((ref) => ref.id === id);
  }
  async function notices(id) {
    const { results } = await db
      .prepare(
        "SELECT json_extract(value,'$.notice') AS notice FROM studio_records WHERE kind='job' AND json_extract(value,'$.type')='notify' AND json_extract(value,'$.refId')=?",
      )
      .bind(id)
      .all();
    return results.map((row) => row.notice).join('\n');
  }
  async function finishRender(refId) {
    const job = await claim();
    assert.equal(job.type, 'render');
    assert.equal(job.ref.id, refId);
    await studio.action(job, 'finish', { error: 'End of isolated approval fixture' });
  }

  const first = await send('reel-1', 'chat-1', 'Can you adapt this?', true);
  const recommended = await suggest(first.id, existing);
  assert.equal(recommended.suggestion.accountId, accountId);
  assert.match(await notices(first.id), /Reply “use that account”/);
  const confirmed = await Promise.all([
    send('accept-1', 'chat-1', 'Use the suggested account!'),
    send('accept-1', 'chat-1', 'Use the suggested account!'),
  ]);
  assert.ok(confirmed.every((value) => value.id === first.id));
  let state = await library();
  assert.equal(state.drafts.filter((d) => d.refId === first.id).length, 1);
  assert.equal(state.references.find((r) => r.id === first.id).accountId, accountId);
  await finishRender(first.id);

  const second = await send('reel-2', 'chat-1', 'Adapt this format', true);
  await suggest(second.id, candidate);
  assert.match(await notices(second.id), /Reply “create that profile”/);
  await send('mismatch', 'chat-1', 'use that account');
  state = await library();
  assert.equal(state.accounts.length, 2);
  assert.equal(state.drafts.filter((d) => d.refId === second.id).length, 0);
  await Promise.all([
    send('accept-2', 'chat-1', 'create that profile'),
    send('accept-2', 'chat-1', 'create that profile'),
  ]);
  state = await library();
  assert.equal(state.accounts.length, 3);
  const newProfile = state.accounts.find((a) => a.handle === 'threelines');
  assert.equal(newProfile.canPublish, false);
  assert.equal(newProfile.platform, 'instagram');
  assert.equal(state.drafts.filter((d) => d.refId === second.id).length, 1);
  assert.equal(state.references.find((r) => r.id === second.id).accountId, newProfile.id);
  await finishRender(second.id);

  const sameA = await send('reel-3', 'chat-2', 'Please adapt.', true);
  await suggest(sameA.id, existing);
  const sameB = await send('reel-4', 'chat-2', 'Please adapt.', true);
  await suggest(sameB.id, existing);
  const count = (await library()).references.length;
  await send('ambiguous', 'chat-2', 'Yes.');
  await send('ambiguous-explicit', 'chat-2', 'use that account');
  await send('other-chat', 'unrelated-chat', 'use that account');
  state = await library();
  assert.equal(state.references.length, count);
  assert.equal(
    state.references.filter((r) => [sameA.id, sameB.id].includes(r.id) && r.status === 'needs_review')
      .length,
    2,
  );
  assert.equal(state.drafts.filter((d) => [sameA.id, sameB.id].includes(d.refId)).length, 0);
  assert.match((await notices(sameA.id)) + (await notices(sameB.id)), /Several references/);

  const third = await send(
    'reel-5',
    'chat-3',
    'A coffee machine gives a deadpan office interview.',
    true,
  );
  const fallback = await suggest(third.id, {
    accountId: 'acct_example',
    reason: 'The demo is about coffee machines.',
  });
  assert.notEqual(fallback.suggestion.accountId, 'acct_example');
  const addressed = await send('reel-demo', 'chat-4', 'For @coffeecounter', true);
  assert.equal(
    (await library()).references.find((r) => r.id === addressed.id).accountId,
    'acct_example',
  );
});

test('a shared drill Reel, two requested subjects and a later style direction produce two linked drafts', async (t) => {
  const { db, post, studio, library } = await fixture(t);
  const { id: accountId } = await (
    await post('accounts', {
      name: 'Underneath',
      handle: 'underneath',
      platform: 'instagram',
      about: 'Engineering mechanisms and hardware.',
    })
  ).json();
  const base = Date.now() - 60000,
    chatId = 'owner-drill-thread';
  const messages = [
    {
      eventId: 'drill',
      url: 'https://www.instagram.com/reel/drill/',
      note: '',
      sentAt: new Date(base).toISOString(),
    },
    {
      eventId: 'hardware',
      note: 'Make this video for gpus and one for cpus as well',
      sentAt: new Date(base + 111).toISOString(),
    },
    {
      eventId: 'style',
      note: 'Use the formatting and style of the video',
      sentAt: new Date(base + 20111).toISOString(),
    },
  ];
  const send = (body) => studio.post('/api/worker/inbound', { chatId, ...body });
  const claim = async () =>
    (await studio.post('/api/worker/claim', { messaging: false, publishingAccounts: [] })).job;
  const first = await send(messages[0]);
  assert.match(first.ack.text, /received your reference/);
  assert.equal(await claim(), null);
  assert.equal((await send(messages[1])).id, first.id);
  assert.equal((await send(messages[2])).id, first.id);
  assert.equal((await send(messages[1])).duplicate, true);
  assert.equal(await claim(), null);
  let state = await library();
  assert.equal(state.references.length, 1);
  assert.equal(state.references[0].note, messages[1].note + '\n' + messages[2].note);
  const summary = await db
    .prepare(
      "SELECT count(*) AS n FROM studio_records WHERE kind='job' AND state='queued' AND json_extract(value,'$.type')='analyze'",
    )
    .first('n');
  assert.equal(summary, 1);
  await afterQuietWindow(db, first.id);
  const outdated = await claim();
  assert.equal(
    (await send({ eventId: 'precision', note: 'Keep each reveal under two seconds.' })).id,
    first.id,
  );
  await assert.rejects(
    studio.action(outdated, 'finish', { analysis: { summary: 'old brief' } }),
    (e) => e.status === 409,
  );
  assert.equal(await claim(), null);
  await afterQuietWindow(db, first.id);
  const current = await claim();
  assert.equal(current.ref.url, messages[0].url);
  assert.match(current.ref.note, /two seconds/);
  await studio.action(current, 'finish', {
    analysis: {
      sourceAvailable: true,
      mode: 'media',
      summary: 'A drill is explained with a tightly paced cutaway.',
      duration: 55,
      sampledFrameCount: 56,
      frames: ['/private/tmp/frame.jpg'],
      rawSecret: 'unused',
      evidence: {
        timeline: {
          duration: 55,
          sampleCount: 56,
          intervalSeconds: 1,
          coverageStart: 0,
          coverageEnd: 54.9,
          boundaries: [2.5, 19],
          keyframes: [{ at: 0, meanColor: '#abcdef' }],
        },
        audio: {
          status: 'analyzed',
          description: 'Measured a rhythmic pulse.',
          musicProfile: {
            tempoBpm: 105,
            pulseConfidence: 0.88,
            toneShare: 0.7,
            levelCurve: [{ at: 2, levelDb: -21 }],
            privateData: '/tmp/file',
          },
          duration: 55,
          measuredThrough: 55,
          events: [{ start: 2, end: 3, label: 'Transient', confidence: 0.8 }],
          onsets: [2],
        },
      },
      formatBlueprint: {
        version: 1,
        duration: 55,
        sampleCount: 56,
        opening: 'Drill in profile.',
        pacing: 'Cut away to working components.',
        style: 'Physical teardown',
        storyPrinciple: 'Opening the casing connects the exterior to the moving gears.',
        framing: 'Centered object',
        palette: 'Grayscale studio',
        timingPrecision: 'Estimated from visual samples.',
        beats: [
          {
            start: 0,
            end: 2.5,
            role: 'hook',
            visual: 'A drill fills the frame.',
            overlay: 'How?',
            motion: 'Static',
            transition: 'Cut',
          },
          {
            start: 2.5,
            end: 19,
            role: 'cutaway',
            visual: 'The casing opens.',
            overlay: 'Gearbox',
            motion: 'The drill rotates.',
            transition: 'Dissolve',
          },
          {
            start: 19,
            end: 55,
            role: 'operation',
            visual: 'The gears turn.',
            overlay: '',
            motion: 'Rotation',
            transition: 'End',
          },
        ],
      },
    },
    suggestion: { accountId, reason: 'This profile explains mechanisms.' },
  });
  assert.equal((await post('references/' + first.id + '/inspect', {})).status, 200);
  assert.equal((await post('references/' + first.id + '/inspect', {})).status, 409);
  const fresh = await claim();
  assert.equal(fresh.type, 'analyze');
  assert.equal(fresh.analysis, null);
  await studio.action(fresh, 'finish', { needsSource: true, error: 'Player temporarily unavailable.' });
  assert.equal((await library()).references[0].inspection.duration, 55);
  assert.equal((await send({ eventId: 'approval', note: 'use that account' })).id, first.id);
  state = await library();
  assert.equal(state.references.length, 1);
  assert.deepEqual(state.drafts.map((d) => d.direction).sort(), ['CPUs', 'GPUs']);
  assert.ok(state.drafts.every((d) => d.refId === first.id && d.accountId === accountId));
  const render = await claim();
  assert.ok(['CPUs', 'GPUs'].includes(render.draft.direction));
  assert.equal(render.analysis.formatBlueprint.beats.length, 3);
  assert.equal(render.analysis.formatBlueprint.palette, 'Grayscale studio');
  assert.equal(render.analysis.evidence.audio.status, 'analyzed');
  assert.equal(render.analysis.evidence.audio.events[0].label, 'Transient');
  assert.equal(render.analysis.formatBlueprint.audioEvidence.musicProfile.tempoBpm, 105);
  assert.deepEqual(render.analysis.formatBlueprint.audioEvidence.musicProfile.levelCurve, [
    { at: 2, levelDb: -21 },
  ]);
  assert.equal(render.analysis.evidence.audio.musicProfile.privateData, undefined);
  const inspection = state.references[0].inspection;
  assert.equal(inspection.scope, 'Sampled video frames');
  assert.equal(inspection.sampleCount, 56);
  assert.equal(inspection.duration, 55);
  assert.equal(inspection.beats[1].overlay, 'Gearbox');
  assert.match(inspection.storyPrinciple, /moving gears/);
  assert.equal(inspection.audioStatus, 'Audio was analyzed.');
  assert.equal(inspection.audioMeasuredThrough, 55);
  assert.doesNotMatch(JSON.stringify(inspection), /frame.jpg|rawSecret/);
  await studio.action(render, 'finish', { error: 'Fixture stop' });
  const sibling = await claim();
  assert.notEqual(render.draft.direction, sibling.draft.direction);
  await studio.action(sibling, 'finish', { error: 'Fixture stop' });
  const next = await send({ eventId: 'next', url: 'https://www.instagram.com/reel/next/', note: '' });
  assert.notEqual(next.id, first.id);
  await afterQuietWindow(db, next.id);
  const needs = await claim();
  await studio.action(needs, 'finish', {
    needsSource: true,
    error: 'The link did not provide playable video.',
    analysis: { mode: 'unavailable', sourceAvailable: false },
  });
  const why = await send({ eventId: 'why', note: "Why couldn't you inspect the reel?" });
  assert.equal(why.id, next.id);
  assert.match(why.ack.text, /did not provide playable video/);
  // A later unavailable link leaves the assigned drill as the last inspected source in this conversation.
  const questions = [
    ['format-question', 'What makes this reel work?', /moving gears/],
    ['story-question', 'How does it tell the story?', /The gears turn/],
    ['audio-question', 'What is the audio style?', /Measured a rhythmic pulse/],
    [
      'visual-question',
      'What is the visual style?',
      /Physical teardown.*Centered object.*Grayscale studio/,
    ],
    ['camera-question', 'How is it shot?', /Centered object/],
  ];
  for (const [eventId, note, evidence] of questions) {
    const result = await send({ eventId, note });
    assert.equal(result.id, first.id);
    assert.match(result.ack.text, evidence);
    const duplicate = await send({ eventId, note });
    assert.equal(duplicate.duplicate, true);
    const row = await db
      .prepare("SELECT value FROM studio_records WHERE kind='job' AND id=?")
      .bind(result.ack.id)
      .first();
    assert.equal(JSON.parse(row.value).notice, result.ack.text);
  }
  const other = await send({
    chatId: 'different-thread',
    eventId: 'different-audio',
    note: 'What is the audio style?',
  });
  assert.equal(other.id, null);
  assert.equal(other.ack, undefined);
  const instruction = 'Use the audio style of the previous reel for this draft.';
  const editing = await send({ eventId: 'sound-direction', note: instruction });
  assert.equal(editing.id, next.id);
  const refs = (await library()).references;
  assert.ok(refs.find((r) => r.id === next.id).note.includes(instruction));
  assert.doesNotMatch(refs.find((r) => r.id === first.id).note, /What makes|How does|audio style/);
  assert.equal((await library()).references.length, 2);
});

test('a creative recut keeps the reviewed original, source, account and idempotent render', async (t) => {
  const { post, library, studio } = await fixture(t);
  await post('example', {});
  const original = (await library()).drafts[0];
  const request = {
    revision: original.revision,
    requestId: 'be354361-1721-4ffd-bd2f-ccc4040b21c8',
    direction: 'Make the reveals rhythmic and more tactile.',
  };
  const [first, second] = await Promise.all([
    post('drafts/' + original.id + '/cut', request),
    post('drafts/' + original.id + '/cut', request),
  ]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const cut = (await first.json()).id;
  assert.equal((await second.json()).id, cut);
  const rows = (await library()).drafts;
  const current = rows.find((d) => d.id === cut);
  assert.equal(current.parentId, original.id);
  assert.equal(current.refId, original.refId);
  assert.equal(current.accountId, original.accountId);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((d) => d.id === original.id).mediaId, original.mediaId);
  const { job } = await studio.post('/api/worker/claim', { messaging: false });
  assert.equal(job.draft.id, cut);
  assert.equal(job.draft.revisionDirection, request.direction);
});

test('GPU cooling is an opt-in cut from a finished GPU parent, scoped to its media and account', async (t) => {
  const { db, post, library, studio } = await fixture(t);
  await post('example', {});
  const original = (await library()).drafts[0];
  const request = { revision: original.revision, requestId: 'f40445bc-391b-4d73-acc9-84421253ead4', treatment: 'gpu-cooling' };
  const route = 'drafts/' + original.id + '/cut';
  assert.equal((await post(route, request)).status, 400);
  await db.prepare("UPDATE studio_records SET value=json_set(value, '$.plan.diagram','gpu-parallel-lanes', '$.plan.visualTreatment','machine-cutaway') WHERE id=?").bind(original.id).run();
  const accepted = await post(route, request);
  assert.equal(accepted.status, 200);
  const { id } = await accepted.json();
  assert.equal((await (await post(route, request)).json()).id, id);
  const { job } = await studio.post('/api/worker/claim', { messaging: false });
  assert.equal(job.type, 'render');
  assert.equal(job.draft.requestedTreatment, 'gpu-cooling');
  assert.equal(job.draft.direction, 'What keeps a GPU cool?');
  assert.equal(job.ref.id, original.refId);
  assert.equal(job.account.id, original.accountId);
  assert.equal(job.draft.parentId, original.id);
  assert.equal(job.previousCut.visualTreatment, 'machine-cutaway');
  assert.equal(job.previousMediaId, original.mediaId);
  const learn = await db.prepare("SELECT count(*) AS n FROM studio_records WHERE kind='job' AND json_extract(value, '$.type')='learn' AND json_extract(value, '$.draftId')=?").bind(id).first();
  assert.equal(learn.n, 0);
  const originalAfter = (await library()).drafts.find((row) => row.id === original.id);
  assert.equal(originalAfter.title, original.title);
  assert.equal(originalAfter.mediaId, original.mediaId);
});

test('an owner can reuse an assigned Messages reference for a different workspace account without a new intake, delivery or reassignment', async (t) => {
  const { db, post, studio, library, video } = await fixture(t);
  await post('example', {});
  const original = (await library()).drafts[0];
  await db.prepare("UPDATE studio_records SET value=json_set(value,'$.source','imessage','$.chatId','old-chat','$.note','Use this for GPUs','$.analysis.summary','A drill opens in a workshop.') WHERE id=?").bind(original.refId).run();
  const created = await post('accounts', { name: 'AI in Pixels', handle: 'ai_in_pixels', platform: 'instagram', about: 'Pixel arcade lessons on machine learning', tone: 'Playful and direct.', visualMode: 'pixel-score' });
  const { id: accountId } = await created.json();
  const payload = { accountId, requestId: '9e0ff180-8296-45c9-99a2-32740a5904d2', treatment: 'model-training', direction: 'Use short labels on the rover.' };
  const route = 'references/' + original.refId + '/draft';
  assert.equal((await post(route, { ...payload, accountId: original.accountId })).status, 400);
  const [a, b] = await Promise.all([post(route, payload), post(route, payload)]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const { id } = await a.json(); assert.equal((await b.json()).id, id);
  const capabilities = { messaging: true, accountLearning: true };
  const { job: learning } = await studio.post('/api/worker/claim', capabilities);
  assert.equal(learning.type, 'learn'); assert.equal(learning.account.id, accountId);
  assert.equal(learning.learning.feedback, payload.direction);
  await studio.action(learning, 'finish', { suggestions: [] });
  const { job } = await studio.post('/api/worker/claim', capabilities);
  assert.equal(job.type, 'render'); assert.equal(job.draft.id, id);
  assert.equal(job.draft.creativeBrief, payload.direction); assert.equal(job.account.id, accountId);
  assert.equal(job.draft.requestedTreatment, 'model-training');
  assert.equal(job.ref.id, original.refId); assert.equal(job.analysis.summary, 'A drill opens in a workshop.');
  assert.equal(job.previousCut, undefined);
  const { mediaId } = await studio.upload(job, video);
  await studio.action(job, 'finish', { mediaId, sourceDuration: 5, duration: 5,
    plan: { title: 'Can AI catch a star?', caption: 'The rover learns.', visualTreatment: 'model-training', diagram: 'model-training', summary: 'A new speed tests the learned weights.', scenes: [{ headline: 'Test the rover', duration: 5 }] } });
  const snapshot = await library();
  const rendered = snapshot.drafts.find((d) => d.id === id);
  assert.equal(rendered.accountId, accountId); assert.equal(rendered.supportsTrainingTreatment, true);
  assert.equal(rendered.refId, original.refId); assert.equal(rendered.parentId, undefined);
  assert.equal(snapshot.references.length, 1); assert.equal(snapshot.references[0].accountId, original.accountId);
  assert.equal(snapshot.drafts.find((d) => d.id === original.id).mediaId, original.mediaId);
  assert.equal((await studio.post('/api/worker/claim', capabilities)).job, null);
  const next = await post('drafts/' + id + '/cut', { treatment: 'model-training', requestId: '38a6c5f9-b099-47b5-9b4e-fb1009ca809a', revision: rendered.revision });
  assert.equal(next.status, 200);
  const { job: recut } = await studio.post('/api/worker/claim', capabilities);
  assert.equal(recut.previousCut.visualTreatment, 'model-training'); assert.equal(recut.account.id, accountId);
  await studio.action(recut, 'finish', { needsSource: true, error: 'Fixture failure.' });
  assert.equal((await library()).references[0].status, 'assigned');
  assert.equal((await studio.post('/api/worker/claim', capabilities)).job, null);
});

test('a private soundtrack comparison keeps the approved media snapshot, edited copy and trims without creative planning or learning', async (t) => {
  const { db, post, studio, library, video } = await fixture(t);
  await post('example', {});
  const original = (await library()).drafts[0];
  const route = 'drafts/' + original.id + '/cut';
  const request = { revision: original.revision, requestId: '71419479-ada4-4c26-8252-8f48e936bbdc', soundtrack: 'arcade-groove-v1' };
  assert.equal((await post(route, request)).status, 400);
  const row = JSON.parse(await db.prepare('SELECT value FROM studio_records WHERE id=?').bind(original.id).first('value'));
  const basePlan = { ...row.plan, visualTreatment: 'model-training', diagram: 'model-training', unavailableSoundtrack: 'arcade-action-v1' };
  const before = { ...row, plan: basePlan, title: 'The edited catch', caption: 'My caption', trimStart: 0.5, trimEnd: 0.75 };
  await db.prepare('UPDATE studio_records SET value=? WHERE id=?').bind(JSON.stringify(before), original.id).run();
  const [first, retry] = await Promise.all([post(route, request), post(route, request)]);
  assert.equal(first.status, 200); assert.equal(retry.status, 200);
  const { id } = await first.json(); assert.equal((await retry.json()).id, id);
  const { job } = await studio.post('/api/worker/claim', { accountLearning: true, messaging: true });
  assert.equal(job.type, 'render'); assert.equal(job.draft.id, id); assert.equal(job.draft.soundtrackBaseMediaId, original.mediaId);
  assert.equal(job.draft.title, before.title); assert.equal(job.draft.caption, before.caption);
  assert.equal(job.draft.trimStart, 0.5); assert.equal(job.draft.trimEnd, 0.75);
  assert.deepEqual(job.draft.plan.scenes, before.plan.scenes); assert.equal(job.draft.plan.trainingSoundtrack,request.soundtrack);
  assert.equal(job.draft.plan.unavailableSoundtrack, undefined);
  const { mediaId } = await studio.upload(job, video);
  await studio.action(job,'finish',{mediaId, plan:job.draft.plan, sourceDuration:before.sourceDuration, duration:before.sourceDuration-1.25});
  const drafts = (await library()).drafts;
  const child = drafts.find((d) => d.id === id), parent = drafts.find((d) => d.id === original.id);
  assert.equal(child.soundtrackLabel, 'Arcade groove'); assert.equal(child.soundtrackFallback, undefined);
  assert.equal(child.soundtrackBaseMediaId, undefined); assert.equal(child.title, before.title);
  assert.equal(parent.mediaId, original.mediaId); assert.equal(parent.trainingSoundtrack, 'original'); assert.equal(parent.soundtrackLabel, undefined);
  assert.equal((await studio.post('/api/worker/claim', { accountLearning: true, messaging: true })).job, null);
  const saved = JSON.parse(await db.prepare('SELECT value FROM studio_records WHERE id=?').bind(id).first('value'));
  assert.equal(saved.soundtrackBaseMediaId, null);
});
