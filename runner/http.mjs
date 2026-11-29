const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
export const MIB = 1024 * 1024;

export function studioOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    throw new Error('Use HTTPS for a remote studio. Loopback HTTP is supported for local development.');
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/')
    throw new Error('Supply a plain studio origin.');
  return url.origin;
}

export async function readLimited(stream, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Attachment exceeds the upload limit.'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createStudio(env, request = fetch) {
  const origin = studioOrigin(env.REEL_STUDIO_URL);
  if (!env.REEL_RUNNER_TOKEN) throw new Error('Set REEL_RUNNER_TOKEN to the studio pairing token.');
  const credentials = { authorization: 'Bearer ' + env.REEL_RUNNER_TOKEN };
  if (env.SITES_ACCESS_TOKEN) credentials['OAI-Sites-Authorization'] = 'Bearer ' + env.SITES_ACCESS_TOKEN;
  async function send(path, init = {}) {
    if (!path.startsWith('/api/') || new URL(path, origin).origin !== origin)
      throw new Error('Invalid studio API path.');
    const res = await request(origin + path, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
      headers: { ...credentials, ...init.headers },
    });
    if (!res.ok) {
      let detail;
      try {
        detail = (await res.json()).error;
      } catch {}
      throw Object.assign(
        new Error(
          'Studio HTTP ' + res.status + (typeof detail === 'string' ? ': ' + detail.slice(0, 350) : ''),
        ),
        { status: res.status },
      );
    }
    return res;
  }
  return {
    origin,
    async post(path, body) {
      const res = await send(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return res.status === 204 ? {} : res.json();
    },
    async inbound(form) {
      return (await send('/api/worker/inbound', { method: 'POST', body: form })).json();
    },
    async media(id) {
      const res = await send('/api/media/' + encodeURIComponent(id));
      return readLimited(res.body, 32 * MIB);
    },
    async upload(job, file) {
      const res = await send('/api/worker/jobs/' + encodeURIComponent(job.id) + '/media', {
        method: 'PUT',
        headers: { 'Content-Type': 'video/mp4', 'X-Job-Lease': job.lease },
        body: file,
      });
      return res.json();
    },
    async action(job, type, fields = {}) {
      return this.post('/api/worker/jobs/' + encodeURIComponent(job.id) + '/' + type, {
        lease: job.lease,
        ...fields,
      });
    },
  };
}
