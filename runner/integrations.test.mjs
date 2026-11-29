import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { verifySignature, parseInbound, listenForMessages, createLinq } from './linq.mjs';
import { instagramPublisher, publishJournal } from './instagram.mjs';
import { createStudio } from './http.mjs';
import { createInstagramOnboarding } from './instagram-oauth.mjs';

const text = 'https://www.instagram.com/reel/example/ use the reveal for @orbitnotes';
function event() {
  return {
    api_version: 'v3',
    event_type: 'message.received',
    event_id: 'delivery-1',
    data: {
      id: 'msg-1',
      direction: 'inbound',
      chat: { id: 'chat-1', is_group: false, owner_handle: { handle: '+1999' } },
      sender_handle: { handle: '+1222' },
      parts: [{ type: 'text', value: text }],
    },
  };
}
const senders = new Set(['+1222']);
const secret = 'whsec_' + randomBytes(32).toString('base64');
function signed(raw, ts = Math.floor(Date.now() / 1000)) {
  const id = 'delivery-1';
  const digest = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
    .update(id + '.' + ts + '.')
    .update(raw)
    .digest('base64');
  return { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': 'v1,' + digest };
}
test('signed envelopes must match raw bytes, time and receiver', () => {
  const raw = Buffer.from(JSON.stringify(event()));
  const h = signed(raw);
  assert.equal(verifySignature(secret, h, raw), true);
  assert.equal(verifySignature(secret, h, Buffer.from('changed')), false);
  assert.equal(verifySignature(secret, signed(raw, Math.floor(Date.now() / 1000) - 302), raw), false);
  const msg = parseInbound(event(), senders, '+1999');
  assert.equal(msg.eventId, 'linq:msg-1');
  assert.equal(msg.chatId, 'chat-1');
  assert.equal(msg.url, 'https://www.instagram.com/reel/example/');
  assert.equal(msg.note, 'use the reveal for @orbitnotes');
  assert.equal(parseInbound(event(), senders, '+1998'), null);
  const outbound = event();
  outbound.data.direction = 'outbound';
  assert.equal(parseInbound(outbound, senders), null);
  const group = event();
  group.data.chat.is_group = true;
  assert.equal(parseInbound(group, senders), null);
  const replay = event();
  replay.event_id = 'different';
  assert.equal(parseInbound(replay, senders).eventId, msg.eventId);
});
test('webhook persists complete allowlisted input before acknowledging and rejects forged requests', async (t) => {
  const calls = [];
  const server = listenForMessages({
    env: {
      LINQ_ALLOWED_SENDERS: '+1222',
      LINQ_WEBHOOK_SECRET: secret,
      LINQ_LINE: '+1999',
      RUNNER_PORT: '0',
    },
    studio: {
      inbound: async (f) => {
        calls.push(Object.fromEntries(f));
      },
    },
    linq: {},
  });
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/webhooks/linq?version=2026-02-03',
    raw = JSON.stringify(event());
  let res = await fetch(url, { method: 'POST', body: raw, headers: signed(raw) });
  assert.equal(res.status, 204);
  assert.equal(calls.length, 1);
  res = await fetch(url, { method: 'POST', body: raw });
  assert.equal(res.status, 401);
  assert.equal(calls.length, 1);
  const outside = event();
  outside.data.sender_handle.handle = '+1234';
  const other = JSON.stringify(outside);
  res = await fetch(url, { method: 'POST', body: other, headers: signed(other) });
  assert.equal(res.status, 204);
  assert.equal(calls.length, 1);
});
test('Linq posts rendered MP4 attachment and an idempotent reply exactly to its existing chat', async () => {
  const calls = [],
    video = Buffer.from('mp4');
  const api = createLinq('fixture', async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith('/attachments'))
      return Response.json({
        attachment_id: 'upload-id',
        upload_url: 'https://bucket.example/put',
        http_method: 'PUT',
        required_headers: { 'content-type': 'video/mp4' },
      });
    if (String(url).includes('/put')) return new Response('');
    return Response.json({ id: 'msg' });
  });
  await api.reply('some-chat', 'some-job', 'Draft ready', video);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].init.headers.Authorization, undefined);
  assert.deepEqual(calls[1].init.body, video);
  assert.equal(calls[2].url, 'https://api.linqapp.com/api/partner/v3/chats/some-chat/messages');
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    message: {
      parts: [
        { type: 'text', value: 'Draft ready' },
        { type: 'media', attachment_id: 'upload-id' },
      ],
      idempotency_key: 'reel-workspace:some-job',
    },
  });
});
test('studio sender keeps its service tokens on the configured origin', async () => {
  const calls = [];
  const studio = createStudio(
    { REEL_STUDIO_URL: 'https://studio.example', REEL_RUNNER_TOKEN: 'foo', SITES_ACCESS_TOKEN: 'bar' },
    async (url, init) => {
      calls.push({ url, init });
      return Response.json({ job: null });
    },
  );
  await studio.post('/api/worker/claim', { messaging: false, publishingAccounts: [] });
  assert.equal(calls[0].init.headers['OAI-Sites-Authorization'], 'Bearer bar');
  assert.equal(calls[0].init.redirect, 'error');
  await assert.rejects(studio.post('https://attacker.example/a', {}));
  assert.equal(calls.length, 1);
});
const account = { handle: 'orbitnotes', externalId: '1234', accessToken: 'secret-token' };
const job = {
  account: { platform: 'instagram', handle: '@orbitnotes' },
  draft: { id: 'draft1', revision: 1, caption: 'Test clip' },
};
async function publisherFixture(t, { loseAck = false, wrongName = false, refuseFirstPublish = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'reel-ig-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let dispatched = 0,
    checks = 0,
    requests = 0;
  const file = Buffer.from('mp4');
  const pub = instagramPublisher({
    accounts: [account],
    journal: publishJournal(dir),
    delay: async () => {},
    request: async (u, i) => {
      const url = String(u);
      requests++;
      if (url.includes('fields=id,username'))
        return Response.json({ id: '1234', username: wrongName ? 'other' : 'orbitnotes' });
      if (url.endsWith('/media')) {
        assert.equal(i.body.get('upload_type'), 'resumable');
        return Response.json({
          id: '5555',
          uri: 'https://rupload.facebook.com/ig-api-upload/v24.0/5555',
        });
      }
      if (url.includes('rupload.facebook.com')) {
        assert.deepEqual(i.body, file);
        assert.equal(i.headers.file_size, '3');
        return Response.json({ success: true });
      }
      if (url.includes('fields=status_code')) return Response.json({ status_code: 'FINISHED' });
      if (url.endsWith('media_publish')) {
        dispatched++;
        if (loseAck) throw new Error('Dropped');
        if (refuseFirstPublish && dispatched === 1)
          return Response.json({ error: { type: 'OAuthException', code: 200 } }, { status: 403 });
        return Response.json({ id: '8888' });
      }
      if (url.includes('permalink'))
        return Response.json({ permalink: 'https://www.instagram.com/reel/abcdef/' });
      throw new Error('Unhandled graph request');
    },
  });
  return {
    run: () =>
      pub({
        job,
        video: file,
        verifyLease: async () => {
          checks++;
        },
      }),
    stats: () => ({ dispatched, checks, requests }),
  };
}
test('Meta account is verified, private bytes upload, confirmed publication and replay stay single', async (t) => {
  const f = await publisherFixture(t);
  assert.equal((await f.run()).postId, '8888');
  assert.equal((await f.run()).postId, '8888');
  assert.equal(f.stats().dispatched, 1);
  assert.equal(f.stats().checks, 1);
});
test('unknown Meta dispatch cannot silently publish twice', async (t) => {
  const f = await publisherFixture(t, { loseAck: true });
  await assert.rejects(f.run(), (e) => e.uncertain === true);
  await assert.rejects(f.run(), (e) => e.uncertain === true);
  assert.equal(f.stats().dispatched, 1);
});
test('Meta permission refusal stays actionable and permits a subsequent approved publish', async (t) => {
  const f = await publisherFixture(t, { refuseFirstPublish: true });
  await assert.rejects(f.run(), (error) => !error.uncertain && /denied publishing permission/.test(error.message));
  assert.equal(f.stats().dispatched, 1);
  assert.equal((await f.run()).postId, '8888');
  assert.equal((await f.run()).postId, '8888');
  assert.equal(f.stats().dispatched, 2);
});
test('wrong Meta username halts before upload', async (t) => {
  const f = await publisherFixture(t, { wrongName: true });
  await assert.rejects(f.run(), /different account/);
  assert.equal(f.stats().requests, 1);
});

test('owner ticket, callback cookie, permissions and explicit selection guard private Meta sign-in', async (t) => {
  const stateDir = await mkdtemp(join(tmpdir(), 'reel-connect-test-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const env = {
    RUNNER_HOST: '127.0.0.1',
    RUNNER_PORT: '0',
    REEL_RUNNER_PUBLIC_URL: 'https://runner.example',
    REEL_RUNNER_TOKEN: 'pairing-fixture',
    META_APP_ID: '42',
    META_APP_SECRET: 'app-secret',
    META_LOGIN_CONFIG_ID: '77',
  };
  const calls = [];
  const onboarding = createInstagramOnboarding({
    env,
    stateDir,
    studio: 'https://studio.example',
    request: async (url, init) => {
      calls.push(url.pathname);
      assert.equal(url.origin, 'https://graph.facebook.com');
      if (url.pathname.endsWith('/oauth/access_token')) {
        assert.equal(url.searchParams.get('client_secret'), 'app-secret');
        if (url.searchParams.has('code')) {
          assert.equal(url.searchParams.get('redirect_uri'), onboarding.callback);
          return Response.json({ access_token: 'short-access' });
        }
        assert.equal(url.searchParams.get('fb_exchange_token'), 'short-access');
        return Response.json({ access_token: 'long-user-access' });
      }
      assert.equal(init.headers.Authorization, 'Bearer long-user-access');
      assert.equal(
        url.searchParams.get('appsecret_proof'),
        createHmac('sha256', 'app-secret').update('long-user-access').digest('hex'),
      );
      if (url.pathname.endsWith('/permissions'))
        return Response.json({
          data: [
            'pages_show_list',
            'pages_read_engagement',
            'instagram_basic',
            'instagram_content_publish',
          ].map((permission) => ({ permission, status: 'granted' })),
        });
      assert.match(url.pathname, /me\/accounts$/);
      return Response.json({
        data: [
          {
            name: 'Orbit <owner>',
            access_token: 'chosen-page-access',
            instagram_business_account: { id: '1234', username: 'OrbitNotes' },
          },
          {
            name: 'Other',
            access_token: 'unchosen-page-access',
            instagram_business_account: { id: '5555', username: 'other' },
          },
        ],
      });
    },
  });
  const server = listenForMessages({ env, studio: {}, linq: null, onboarding });
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/connect/instagram';
  const key = createHash('sha256').update(env.REEL_RUNNER_TOKEN).digest('hex');
  function ticket(exp) {
    const b = Buffer.from(
      JSON.stringify({ exp, nonce: randomUUID(), purpose: 'instagram-connect' }),
    ).toString('base64url');
    return b + '.' + createHmac('sha256', key).update(b).digest('base64url');
  }
  const redirect = { redirect: 'manual' };
  const formAction = (response) => response.headers.get('content-security-policy')
    .split(';').map((directive) => directive.trim()).find((directive) => directive.startsWith('form-action '));
  const unauthenticated = await fetch(endpoint, redirect);
  assert.equal(unauthenticated.status, 403);
  assert.equal(unauthenticated.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(formAction(unauthenticated), "form-action 'self'");
  assert.throws(() => createInstagramOnboarding({ env, stateDir, studio: 'https://*.example' }), /exact workspace hostname/);
  const now = Math.floor(Date.now() / 1000);
  assert.equal((await fetch(endpoint + '?ticket=' + ticket(now - 1), redirect)).status, 403);
  const start = endpoint + '?ticket=' + ticket(now + 300);
  const initial = await fetch(start, redirect);
  assert.equal(initial.status, 303);
  const cookie = initial.headers.get('set-cookie').split(';')[0];
  assert.match(
    initial.headers.get('set-cookie'),
    /HttpOnly; SameSite=Lax; Path=\/connect\/instagram; Secure/,
  );
  assert.equal((await fetch(start, redirect)).status, 403);
  const dialog = new URL(initial.headers.get('location'));
  assert.equal(dialog.origin, 'https://www.facebook.com');
  assert.equal(dialog.searchParams.get('config_id'), '77');
  assert.equal(
    dialog.searchParams.get('redirect_uri'),
    'https://runner.example/connect/instagram/callback',
  );
  const callback = endpoint + '/callback?code=fixture&state=' + dialog.searchParams.get('state');
  assert.equal((await fetch(callback, redirect)).status, 403);
  assert.equal(
    (await fetch(endpoint + '/callback?code=fixture&state=wrong', { ...redirect, headers: { cookie } }))
      .status,
    403,
  );
  assert.equal(calls.length, 0);
  const accepted = await fetch(callback, { ...redirect, headers: { cookie } });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.headers.get('referrer-policy'), 'strict-origin');
  assert.equal(formAction(accepted), "form-action 'self' https://studio.example");
  const html = await accepted.text();
  assert.match(html, /Orbit &lt;owner&gt;/);
  assert.doesNotMatch(html, /page-access|long-user-access|short-access/);
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  async function select(token, id, origin = 'https://runner.example') {
    return fetch(endpoint + '/select', {
      ...redirect,
      method: 'POST',
      headers: { cookie, origin },
      body: new URLSearchParams({ csrf: token, id }),
    });
  }
  assert.equal((await select(csrf, '1234', 'https://other.test')).status, 403);
  assert.equal((await select('bad', '1234')).status, 403);
  assert.equal((await select(csrf, '0000')).status, 403);
  assert.deepEqual(await onboarding.getAccounts(), []);
  const success = await select(csrf, '1234');
  assert.equal(success.status, 303);
  assert.equal(success.headers.get('location'), 'https://studio.example/?accounts=1');
  assert.equal((await select(csrf, '5555')).status, 403);
  assert.deepEqual(await onboarding.getAccounts(), [
    { externalId: '1234', handle: 'orbitnotes', accessToken: 'chosen-page-access' },
  ]);
  const saved = join(stateDir, 'instagram', '1234.json');
  assert.equal((await stat(saved)).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(saved, 'utf8'), /unchosen|long-user|short-access/);
  assert.equal(calls.length, 4);
});

test('Linq polling filters both identities, follows all cursors, resumes after sleep, and retries unacknowledged intake', async (t) => {
  const { createLinqPoller } = await import('./linq-poll.mjs');
  const stateDir = await mkdtemp(join(tmpdir(), 'reel-poll-test-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const line = '+15550000001',
    sender = '+15550000002',
    start = Date.parse('2026-09-02T12:00:00Z');
  const env = {
    LINQ_LINE: line,
    LINQ_ALLOWED_SENDERS: sender,
    LINQ_START_AT: new Date(start).toISOString(),
  };
  let clock = start + 10000,
    failed = false,
    offline = false;
  const persisted = [],
    reads = [];
  const chat = {
    id: 'chat1',
    is_group: false,
    handles: [
      { handle: line, is_me: true },
      { handle: sender, is_me: false },
    ],
  };
  function msg(id, when, fields = {}) {
    return {
      id,
      chat_id: 'chat1',
      created_at: new Date(when).toISOString(),
      is_from_me: false,
      from_handle: { handle: sender, is_me: false },
      parts: [{ type: 'text', value: 'Reference ' + id }],
      ...fields,
    };
  }
  let records = [
    msg('older', start - 1),
    msg('third', start + 6000),
    msg('first', start + 100),
    msg('echo', start + 1, { is_from_me: true }),
    msg('wrong', start + 2, { from_handle: { handle: '+15550000999' } }),
    msg('second', start + 500),
  ];
  const linq = {
    async listChats(from, to, c) {
      assert.equal(from, line);
      assert.equal(to, sender);
      if (offline) throw new Error('temporarily unavailable');
      return c
        ? { chats: [chat], next_cursor: null }
        : {
            chats: [
              { ...chat, id: 'group', is_group: true },
              {
                ...chat,
                id: 'wrong-line',
                handles: [{ handle: '+15551111111', is_me: true }, { handle: sender }],
              },
            ],
            next_cursor: 'page2',
          };
    },
    async listMessages(id, c) {
      reads.push([id, c]);
      assert.equal(id, 'chat1');
      return c
        ? { messages: records.slice(2), next_cursor: null }
        : { messages: records.slice(0, 2), next_cursor: 'more' };
    },
  };
  const studio = {
    async inbound(form) {
      const id = form.get('eventId');
      if (failed && id === 'linq:night') throw new Error('retry');
      persisted.push(id);
      assert.equal(form.get('chatId'), 'chat1');
    },
  };
  const create = () => createLinqPoller({ env, stateDir, studio, linq, now: () => clock });
  let poller = await create();
  assert.equal(poller.healthy, false);
  await poller.pollOnce();
  assert.equal(poller.healthy, true);
  assert.deepEqual(persisted, ['linq:first', 'linq:second', 'linq:third']);
  await poller.pollOnce();
  assert.equal(persisted.length, 3);
  assert.equal(reads.length, 4);
  records.push(msg('late-arrival', start + 2000));
  clock += 10000;
  await poller.pollOnce();
  assert.equal(persisted.at(-1), 'linq:late-arrival');
  const lastAwake = clock;
  clock += 10 * 60 * 60 * 1000;
  records.push(msg('night', lastAwake + 600000), msg('morning', clock - 5000));
  poller = await create();
  offline = true;
  await assert.rejects(poller.pollOnce());
  assert.equal(poller.healthy, false);
  offline = false;
  failed = true;
  await assert.rejects(poller.pollOnce());
  failed = false;
  await poller.pollOnce();
  assert.deepEqual(persisted.slice(-2), ['linq:night', 'linq:morning']);
  const restarted = await create();
  await restarted.pollOnce();
  assert.equal(persisted.length, 6);
});

test('Linq polling adapter encodes line, sender and opaque cursors on the authorized endpoints', async () => {
  const calls = [];
  const linq = createLinq('fake', async (url, init) => {
    calls.push([new URL(url), init.headers.Authorization]);
    return Response.json({ messages: [], next_cursor: null });
  });
  await linq.listChats('+15550000001', 'user@icloud.com', 'opaque+/==');
  await linq.listMessages('chat-id', 'cursor+==');
  assert.equal(calls[0][0].pathname, '/api/partner/v3/chats');
  assert.equal(calls[0][0].searchParams.get('from'), '+15550000001');
  assert.equal(calls[0][0].searchParams.get('to'), 'user@icloud.com');
  assert.equal(calls[0][0].searchParams.get('cursor'), 'opaque+/==');
  assert.equal(calls[1][0].pathname, '/api/partner/v3/chats/chat-id/messages');
  assert.equal(calls[1][0].searchParams.get('cursor'), 'cursor+==');
  assert.equal(calls[1][1], 'Bearer fake');
});

test('render reuses measured reference evidence across variants without downloading the Reel again', async (t) => {
  const { performJob } = await import('./jobs.mjs');
  const { writeFile } = await import('node:fs/promises');
  const workDir = await mkdtemp(join(tmpdir(), 'cached-reel-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  const blueprint = {
    duration: 8,
    beats: [{ start: 0, end: 8, role: 'hook', visual: 'A device opens' }],
  };
  const timeline = { sampleCount: 9, coverageStart: 0, coverageEnd: 8 };
  for (const direction of ['GPUs', 'CPUs']) {
    const job = {
      type: 'render',
      id: 'render-' + direction,
      ref: {
        url: 'https://www.instagram.com/reel/test/',
        attachmentId: 'original.mp4',
        note: 'Use the style of the video.',
      },
      account: direction === 'CPUs' ? { visualMode: 'pixel-score', tone: 'steady pace' } : {},
      draft: {
        id: 'draft-' + direction,
        direction,
        revisionDirection: 'Cut on the musical accents. Speed up near the end.',
      },
      analysis: {
        mode: 'media',
        sourceAvailable: true,
        usable: true,
        summary: 'Timed source reference',
        formatBlueprint: blueprint,
        evidence: { timeline, audio: { status: 'no_track' } },
      },
    };
    const studio = {
      media: () => assert.fail('Unexpected source download'),
      upload: async () => ({ mediaId: 'fixture.mp4' }),
    };
    const media = {
      analyzeReference: () => assert.fail('Unexpected resampling'),
      planDraft: async (p) => {
        assert.deepEqual(p.reference.frames, []);
        assert.equal(p.reference.formatBlueprint, blueprint);
        assert.equal(p.reference.timeline, timeline);
        assert.equal(p.direction, direction);
        assert.match(p.revisionDirection, /Cut on the musical accents/);
        return {
          duration: 8,
          motionArc: 'accelerating',
          diagram: 'cpu-instruction',
          format: 'pixel-explainer',
          scenes: [{ duration: 3 }, { duration: 3 }, { duration: 2 }],
        };
      },
      prepareDraftArt: async (p) => {
        assert.equal(direction, 'GPUs');
        assert.equal(p.draftId, job.draft.id);
        assert.equal(p.reference.formatBlueprint, blueprint);
        return { key: 'art-' + direction };
      },
      renderDraft: async (p) => {
        if (direction === 'CPUs') {
          assert.equal(p.plan.visualMode, 'pixel-score');
          assert.equal(p.plan.motionArc, 'accelerating');
          assert.equal(p.plan.artDirection, undefined);
        } else assert.deepEqual(p.plan.artDirection, { key: 'art-' + direction });
        await writeFile(p.outputPath, 'fixture');
        return { outputPath: p.outputPath, duration: 8 };
      },
    };
    assert.equal((await performJob({ job, studio, workDir, media })).mediaId, 'fixture.mp4');
  }
});
