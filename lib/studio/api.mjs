import {
  auth,
  requireThat,
  text,
  make,
  get,
  need,
  commit,
  changed,
  profile,
  fields,
  uid,
  clock,
  response,
  digest,
  bucket,
  HttpError,
} from './store.mjs';
import {
  snapshot,
  newReference,
  updateReference,
  reinspectReference,
  assign,
  draftFromReference,
  editDraft,
  newCut,
  queuePublish,
  retryDraft,
  loadExample,
  EXAMPLE_MEDIA,
  connection,
} from './library.mjs';
import { claim, heartbeat, upload, finish } from './jobs.mjs';
import exampleVideo from '../../public/example-reel.mp4?inline';
import { accountMemory, manageMemory } from './account-memory.mjs';
import { combineFollowups } from './combine.mjs';

async function media(request, id) {
  requireThat(/^[a-z0-9_-]{1,150}\.(mp4|webm|mov)$/i.test(id), 404, 'Video not found.');
  if (id === EXAMPLE_MEDIA) {
    const base64 = exampleVideo.split(',')[1];
    requireThat(base64, 500, 'Example video is unavailable.');
    const buf = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return serveMedia(request, buf.byteLength, 'video/mp4', async (start, end) =>
      buf.slice(start, end + 1),
    );
  }
  const meta = await bucket().head(id);
  requireThat(meta, 404, 'Video not found.');
  return serveMedia(
    request,
    meta.size,
    meta.httpMetadata?.contentType || 'video/mp4',
    async (start, end) =>
      (await bucket().get(id, { range: { offset: start, length: end - start + 1 } }))?.body,
  );
}
async function serveMedia(request, size, type, read) {
  let start = 0,
    end = size - 1;
  const range = request.headers.get('range'),
    headers = {
      'Content-Type': type,
      'Cache-Control': 'private, max-age=3600',
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
    };
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (!m[1] && !m[2]))
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(end, Number(m[2]));
    } else start = Math.max(0, size - Number(m[2]));
    if (start > end || start < 0 || start >= size)
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  }
  headers['Content-Length'] = String(end - start + 1);
  return new Response(request.method === 'HEAD' ? null : await read(start, end), {
    status: range ? 206 : 200,
    headers,
  });
}
function b64(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
async function instagramConnect() {
  const worker = await connection();
  requireThat(
    worker.online && worker.instagramConnectUrl && worker.pairHash,
    409,
    'Configure Meta sign-in on the runner to connect Instagram.',
  );
  const enc = new TextEncoder(),
    payload = b64(
      enc.encode(
        JSON.stringify({
          purpose: 'instagram-connect',
          nonce: crypto.randomUUID(),
          exp: Math.floor(clock() / 1000) + 300,
        }),
      ),
    );
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(worker.pairHash),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = b64(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(payload))));
  return { url: worker.instagramConnectUrl + '?ticket=' + payload + '.' + sig };
}
export async function handle(request) {
  try {
    const path = new URL(request.url).pathname
      .replace(/^\/api\//, '')
      .replace(/\/$/, '')
      .split('/')
      .map(decodeURIComponent);
    const [area, id, verb, action] = path,
      method = request.method;
    const who = await auth(request);
    if (area === 'media' && ['GET', 'HEAD'].includes(method)) return await media(request, id);
    if (area === 'worker') {
      requireThat(who === 'runner', 403, 'A paired render worker is required.');
      if (id === 'jobs' && action === 'media' && method === 'PUT')
        return response(await upload(verb, request));
      requireThat(method === 'POST', 405, 'Unsupported method.');
      const body = await fields(request);
      if (id === 'inbound') return response(await newReference(body, 'imessage'));
      if (id === 'claim')
        return response(await claim(body, await digest(request.headers.get('authorization').slice(7))));
      if (id === 'jobs' && action === 'heartbeat') return response(await heartbeat(verb, body.lease));
      if (id === 'jobs' && action === 'finish') return response(await finish(verb, body));
    } else {
      requireThat(who === 'user', 403, 'Open the signed-in app to make this change.');
      if (area === 'instagram' && id === 'callback' && method === 'GET') {
        const worker = await connection();
        const listener = worker.instagramConnectUrl && new URL(worker.instagramConnectUrl);
        requireThat(
          listener?.hostname === '127.0.0.1' && listener.pathname === '/connect/instagram',
          409,
          'Open Reel Studio on the paired Mac and reconnect Instagram.',
        );
        const incoming = new URL(request.url).searchParams;
        requireThat(
          /^[A-Za-z0-9_-]{30,90}$/.test(incoming.get('state') || ''),
          400,
          'Invalid Instagram connection. Start again from Accounts.',
        );
        listener.pathname += '/callback';
        for (const name of ['state', 'code', 'error'])
          if (incoming.has(name)) listener.searchParams.set(name, incoming.get(name).slice(0, 4096));
        return new Response(null, {
          status: 303,
          headers: {
            Location: listener.href,
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
          },
        });
      }
      if (area === 'studio' && method === 'GET') return response(await snapshot());
      if (area === 'example' && method === 'POST') return response(await loadExample());
      if (area === 'connect' && id === 'instagram' && method === 'POST')
        return response(await instagramConnect());
      if (area === 'pair' && method === 'POST') {
        const token = crypto.randomUUID() + crypto.randomUUID(),
          hash = await digest(token),
          row = await get('worker-key', 'setting');
        const previous = await get('worker-connection', 'setting');
        const reset = previous
          ? [
              changed(previous, {
                seen: 0,
                messaging: false,
                messagingLine: null,
                renderHost: null,
                publishingAccounts: [],
                instagramConnectUrl: '',
                pairHash: null,
              }),
            ]
          : [];
        await commit(
          row ? changed(row, { hash }) : make('setting', { id: 'worker-key', hash }),
          ...reset,
        );
        return response({ token });
      }
      if (area === 'accounts' && id && verb === 'memory' && method === 'GET') {
        return response(await accountMemory(id));
      }
      const body = await fields(request);
      if (area === 'accounts' && id && verb === 'memory' && method === 'PATCH') {
        return response(await manageMemory(id, body));
      }
      if (area === 'accounts' && !id && method === 'POST') {
        const record = make('account', { ...profile(body), id: uid('acct'), createdAt: clock() });
        await commit(record);
        return response({ id: record.id }, 201);
      }
      if (area === 'accounts' && id && method === 'PATCH') {
        const row = await need(id, 'account');
        await commit(changed(row, profile(body, row.data)));
        return response({ id });
      }
      if (area === 'references' && !id && method === 'POST')
        return response(await newReference(body, 'app'), 201);
      if (area === 'references' && id && method === 'PATCH')
        return response(await updateReference(id, body));
      if (area === 'references' && verb === 'inspect' && method === 'POST')
        return response(await reinspectReference(id));
      if (area === 'references' && verb === 'combine' && method === 'POST')
        return response(await combineFollowups(id, body.followups));
      if (area === 'references' && verb === 'assign' && method === 'POST')
        return response(await assign(id, body));
      if (area === 'references' && id && verb === 'draft' && method === 'POST')
        return response(await draftFromReference(id, body));
      if (area === 'drafts' && id && !verb && method === 'PATCH')
        return response(await editDraft(id, body));
      if (area === 'drafts' && verb === 'publish' && method === 'POST')
        return response(await queuePublish(id, body));
      if (area === 'drafts' && verb === 'cut' && method === 'POST')
        return response(await newCut(id, body));
      if (area === 'drafts' && verb === 'retry' && method === 'POST')
        return response(await retryDraft(id, body));
    }
    throw new HttpError(404, 'Endpoint not found.');
  } catch (err) {
    if (!err.status) console.error('Studio API error', err.name, String(err.message).slice(0, 330));
    return response(
      { error: err.status ? err.message : 'Something went wrong in the workspace.' },
      err.status || 500,
    );
  }
}
