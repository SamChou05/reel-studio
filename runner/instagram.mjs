import { readFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const handleOf = (value) =>
  String(value || '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();
export async function configuredInstagram(env) {
  const accounts = env.INSTAGRAM_ACCOUNTS_FILE
    ? JSON.parse(await readFile(env.INSTAGRAM_ACCOUNTS_FILE, 'utf8'))
    : env.INSTAGRAM_ACCESS_TOKEN
      ? [
          {
            handle: env.INSTAGRAM_HANDLE,
            externalId: env.INSTAGRAM_USER_ID,
            accessToken: env.INSTAGRAM_ACCESS_TOKEN,
          },
        ]
      : [];
  if (
    !Array.isArray(accounts) ||
    accounts.some(
      (a) =>
        !/^\d+$/.test(String(a.externalId)) ||
        !/^[a-z0-9._]{1,30}$/.test(handleOf(a.handle)) ||
        !a.accessToken,
    )
  )
    throw new Error('Check your Instagram handle, numerical account ID, and access token configuration.');
  if (new Set(accounts.map((a) => handleOf(a.handle))).size !== accounts.length)
    throw new Error('Remove duplicate Instagram handle credentials.');
  return accounts.map((a) => ({ ...a, handle: handleOf(a.handle), externalId: String(a.externalId) }));
}

export function publishJournal(dir) {
  const file = (id) => join(dir, createHash('sha256').update(id).digest('hex') + '.json');
  return {
    async read(id) {
      try {
        return JSON.parse(await readFile(file(id), 'utf8'));
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    },
    async write(id, data) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = file(id) + '.' + randomUUID();
      await writeFile(tmp, JSON.stringify(data), { mode: 0o600, flush: true });
      await rename(tmp, file(id));
    },
  };
}

class InstagramError extends Error {
  constructor(message, uncertain = false) {
    super(message);
    this.uncertain = uncertain;
  }
}
class InstagramAuthorizationError extends InstagramError {}

// The private MP4 goes directly to Meta. The Instagram account is checked before any upload.
export function instagramPublisher({
  accounts,
  version = 'v24.0',
  journal,
  appSecret,
  request = fetch,
  delay = wait,
}) {
  if (!/^v\d+\.\d+$/.test(version)) throw new Error('Invalid META_GRAPH_VERSION.');
  return async function publish({ job, video, verifyLease }) {
    const identity = accounts.find((a) => a.handle === handleOf(job.account?.handle));
    if (job.account?.platform?.toLowerCase() !== 'instagram' || !identity)
      throw new InstagramError('No Instagram publishing connection matches this profile.');
    const token = identity.accessToken,
      accountId = identity.externalId;
    if (job.account.externalId && String(job.account.externalId) !== accountId)
      throw new InstagramError('This account is linked to a different Instagram identity.');
    const graph = 'https://graph.facebook.com/' + version + '/';
    const auth = { Authorization: 'Bearer ' + token };
    const call = async (path, fields) => {
      const url = new URL(graph + path);
      if (appSecret)
        url.searchParams.set('appsecret_proof', createHmac('sha256', appSecret).update(token).digest('hex'));
      const res = await request(url.href, {
        method: fields ? 'POST' : 'GET',
        headers: auth,
        body: fields ? new URLSearchParams(fields) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(40000),
      });
      const data = await res.json();
      // Only explicit client-side authentication and permission refusals establish
      // that Meta did not accept a publish. Lost responses still need reconciliation.
      if ([400, 401, 403].includes(res.status) && data.error && !data.error.is_transient) {
        if ([102, 190].includes(data.error.code))
          throw new InstagramAuthorizationError(
            'Instagram access expired or was revoked. Reconnect this profile in Accounts.',
          );
        if ([10, 200].includes(data.error.code))
          throw new InstagramAuthorizationError(
            'Instagram denied publishing permission. Reconnect this profile in Accounts and grant content publishing access.',
          );
      }
      if (!res.ok || data.error)
        throw new InstagramError(
          'Instagram rejected the request' +
            (Number.isInteger(data.error?.code) ? ' (code ' + data.error.code + ')' : '') +
            '. Check account permissions and connection.',
        );
      return data;
    };
    const actual = await call(accountId + '?fields=id,username');
    if (String(actual.id) !== accountId || handleOf(actual.username) !== identity.handle)
      throw new InstagramError(
        'Instagram returned a different account. Check its current handle before publishing.',
      );
    const journalKey = job.draft.id + ':' + job.draft.revision + ':' + accountId;
    let state = await journal.read(journalKey);
    if (state?.phase === 'published') return { postId: state.postId, postUrl: state.postUrl || undefined };
    if (state?.phase === 'dispatching') {
      // A lost reply after the publish request may represent a real post. Never issue a second one.
      let result;
      try {
        result = await call(state.container + '?fields=status_code');
      } catch {}
      if (result?.status_code === 'PUBLISHED') return { postId: 'container:' + state.container };
      throw new InstagramError(
        'Instagram may have received the publishing request. Check the account before posting again.',
        true,
      );
    }
    const container = await call(accountId + '/media', {
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: job.draft.caption || '',
      is_ai_generated: 'true',
    });
    if (!/^\d+$/.test(String(container.id)))
      throw new InstagramError('Instagram did not return a valid upload container.');
    const uploadUrl = new URL(
      container.uri || 'https://rupload.facebook.com/ig-api-upload/' + version + '/' + container.id,
    );
    if (
      uploadUrl.origin !== 'https://rupload.facebook.com' ||
      !uploadUrl.pathname.startsWith('/ig-api-upload/')
    )
      throw new InstagramError('Invalid Instagram upload destination.');
    const uploaded = await request(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: 'OAuth ' + token,
        offset: '0',
        file_size: String(video.length),
        'Content-Type': 'application/octet-stream',
      },
      body: video,
      signal: AbortSignal.timeout(120000),
      redirect: 'error',
    });
    if (!uploaded.ok || (await uploaded.json()).success !== true)
      throw new InstagramError('Instagram did not accept the video upload.');
    let ready = false;
    for (let i = 0; i < 6; i++) {
      if (i) await delay(60000);
      const status = (await call(container.id + '?fields=status_code')).status_code;
      if (status === 'FINISHED') {
        ready = true;
        break;
      }
      if (status === 'EXPIRED' || status === 'ERROR')
        throw new InstagramError('Instagram could not process this MP4 (' + status + ').');
    }
    if (!ready)
      throw new InstagramError(
        'Instagram did not finish processing within five minutes. No publish request was sent.',
      );
    await verifyLease();
    await journal.write(journalKey, { phase: 'dispatching', container: container.id });
    let published;
    try {
      published = await call(accountId + '/media_publish', { creation_id: container.id });
      if (!/^\d+$/.test(String(published.id))) throw new Error();
      await journal.write(journalKey, { phase: 'published', postId: String(published.id) });
    } catch (error) {
      if (error instanceof InstagramAuthorizationError) {
        await journal.write(journalKey, { phase: 'rejected', container: container.id });
        throw error;
      }
      throw new InstagramError(
        'Instagram publishing was submitted, but confirmation was lost. Check this account before trying again.',
        true,
      );
    }
    let postUrl;
    try {
      const result = await call(published.id + '?fields=permalink');
      const url = new URL(result.permalink);
      if (url.protocol === 'https:' && ['www.instagram.com', 'instagram.com'].includes(url.hostname))
        postUrl = url.href;
    } catch {}
    return { postId: String(published.id), postUrl };
  };
}
