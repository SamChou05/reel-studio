import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { MIB, readLimited } from './http.mjs';

const BASE = 'https://api.linqapp.com/api/partner/v3';
const allowedMedia = new Set(['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v']);
const safeId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(id);

// Linq v3 uses Standard Webhooks. The resource id persists across provider replays.
export function verifySignature(secret, headers, raw, now = Date.now()) {
  const id = headers['webhook-id'],
    ts = headers['webhook-timestamp'],
    sig = headers['webhook-signature'];
  if (
    !safeId(id) ||
    typeof ts !== 'string' ||
    !/^\d+$/.test(ts) ||
    typeof sig !== 'string' ||
    Math.abs(now / 1000 - Number(ts)) > 300
  )
    return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  if (!key.length) return false;
  const digest = createHmac('sha256', key)
    .update(id + '.' + ts + '.')
    .update(raw)
    .digest();
  return sig.split(' ').some((part) => {
    if (!part.startsWith('v1,')) return false;
    const received = Buffer.from(part.slice(3), 'base64');
    return received.length === digest.length && timingSafeEqual(received, digest);
  });
}

export function parseInbound(event, senders, line) {
  if (event?.api_version !== 'v3' || event.event_type !== 'message.received') return null;
  const d = event.data;
  if (!d) return null;
  const current = Boolean(d.chat),
    message = current ? d : d.message;
  const from = current ? d.sender_handle?.handle : d.from_handle?.handle;
  const to = current ? d.chat.owner_handle?.handle : d.recipient_handle?.handle;
  const group = current ? d.chat.is_group : d.is_group;
  if (
    group !== false ||
    (current ? d.direction !== 'inbound' : d.is_from_me !== false) ||
    !senders.has(String(from).toLowerCase()) ||
    (line && to !== line)
  )
    return null;
  const chatId = current ? d.chat.id : d.chat_id;
  if (!safeId(message?.id) || !safeId(chatId) || !Array.isArray(message.parts)) return null;
  const parts = message.parts.filter((p) => p && typeof p === 'object');
  const texts = parts.filter((p) => p.type === 'text' && typeof p.value === 'string').map((p) => p.value);
  const text = texts.join('\n').trim();
  if (/^(STOP|UNSUBSCRIBE|OPTOUT|OPT OUT|CANCEL|END|QUIT)$/i.test(text)) return null;
  const candidates = [
    ...parts.filter((p) => p.type === 'link' && typeof p.value === 'string').map((p) => p.value),
    ...(text.match(/https?:\/\/[^\s<>]+/gi) || []),
  ];
  let url = '';
  for (const candidate of candidates) {
    try {
      const u = new URL(candidate.replace(/[.,;!)\]}]+$/g, ''));
      if (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        /(^|\.)(instagram\.com|tiktok\.com|youtube\.com|youtu\.be)$/.test(u.hostname)
      ) {
        url = u.href;
        break;
      }
    } catch {}
  }
  const attachment = parts.find(
    (p) =>
      p.type === 'media' &&
      safeId(p.id) &&
      (allowedMedia.has(p.mime_type) || !p.mime_type || p.mime_type === 'application/octet-stream'),
  );
  const attachmentIssue = !attachment && !url && parts.some((p) => p.type === 'media') ? 'unsupported' : '';
  const note = (
    url
      ? text.replace(
          candidates.find((s) => s && text.includes(s) && url.startsWith(s.replace(/[.,;!)\]}]+$/g, ''))) ||
            url,
          '',
        )
      : text
  )
    .trim()
    .slice(0, 3500);
  if (!url && !attachment && !note && !attachmentIssue) return null;
  return {
    sentAt: message.created_at || event.created_at || '',
    eventId: 'linq:' + message.id,
    chatId,
    url,
    note,
    attachment,
    attachmentIssue,
  };
}

export function createLinq(key, request = fetch) {
  async function api(path, method = 'GET', body) {
    const res = await request(BASE + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok)
      throw Object.assign(new Error('Linq API returned HTTP ' + res.status + '.'), { status: res.status });
    return res.json();
  }
  return {
    async listChats(from, to, cursor) {
      const q = new URLSearchParams({ from, to, limit: '100' });
      if (cursor) q.set('cursor', cursor);
      return api('/chats?' + q);
    },
    async listMessages(chatId, cursor) {
      if (!safeId(chatId)) throw new Error('Invalid chat identifier.');
      const q = new URLSearchParams({ limit: '100' });
      if (cursor) q.set('cursor', cursor);
      return api('/chats/' + encodeURIComponent(chatId) + '/messages?' + q);
    },
    async download(attachment) {
      if (attachment.size_bytes > 25 * MIB)
        throw Object.assign(new Error('Reference exceeds 25 MiB.'), { status: 413 });
      let url = attachment.url;
      // Refresh expired ephemeral URLs through the authenticated attachment endpoint.
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!url || attempt)
          url = (await api('/attachments/' + encodeURIComponent(attachment.id))).download_url;
        const u = new URL(url);
        if (u.protocol !== 'https:' || u.username || u.password || u.hostname !== 'cdn.linqapp.com')
          throw new Error('Unsupported Linq attachment location.');
        const res = await request(u, { redirect: 'error', signal: AbortSignal.timeout(60000) });
        if ([401, 403].includes(res.status) && !attempt) continue;
        if (!res.ok)
          throw Object.assign(new Error('Could not retrieve the Linq attachment.'), { status: res.status });
        return readLimited(res.body, 25 * MIB);
      }
      throw new Error('Attachment expired.');
    },
    async reply(chatId, keyId, text, video, title = '') {
      if (!safeId(chatId)) throw new Error('Missing return conversation.');
      const parts = [{ type: 'text', value: text }];
      if (video) {
        const slot = await api('/attachments', 'POST', {
          filename: (title.replace(/[^\p{L}\p{N} -]+/gu, '').trim().slice(0,80) || 'draft') + '.mp4',
          content_type: 'video/mp4',
          size_bytes: video.length,
        });
        if (
          new URL(slot.upload_url).protocol !== 'https:' ||
          !safeId(slot.attachment_id) ||
          slot.http_method !== 'PUT'
        )
          throw new Error('Linq supplied an invalid upload session.');
        const uploaded = await request(slot.upload_url, {
          method: 'PUT',
          headers: slot.required_headers,
          body: video,
          redirect: 'error',
          signal: AbortSignal.timeout(120000),
        });
        if (!uploaded.ok) throw new Error('Linq declined the video attachment.');
        parts.push({ type: 'media', attachment_id: slot.attachment_id });
      }
      await api('/chats/' + encodeURIComponent(chatId) + '/messages', 'POST', {
        message: { parts, idempotency_key: 'reel-workspace:' + keyId },
      });
    },
  };
}

export async function persistInbound(msg, studio, linq) {
  const form = new FormData();
  for (const [key, val] of Object.entries(msg)) if (key !== 'attachment') form.set(key, val || '');
  if (msg.attachment) {
    try {
      const file = await linq.download(msg.attachment);
      form.set(
        'file',
        new Blob([file], { type: msg.attachment.mime_type || 'application/octet-stream' }),
        msg.attachment.filename || 'reference.mp4',
      );
    } catch (e) {
      if (e.status === 413) form.set('attachmentIssue', 'too_large');
      else if ([401, 403, 404, 410].includes(e.status)) form.set('attachmentIssue', 'expired');
      else throw e;
    }
  }
  const result = await studio.inbound(form);
  if (result?.ack && typeof linq.reply === 'function') {
    const link = new URL(studio.origin);
    link.searchParams.set('ref', result.id);
    try {
      await linq.reply(msg.chatId, result.ack.id, result.ack.text + '\n' + link.href);
    } catch {
      console.error('Immediate iMessage acknowledgment deferred to the durable queue.');
    }
  }
}

export function listenForMessages({ env, studio, linq, onboarding }) {
  const senders = new Set(
    (env.LINQ_ALLOWED_SENDERS || '')
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean),
  );
  if (linq && (!env.LINQ_WEBHOOK_SECRET || !senders.size))
    throw new Error('Set LINQ_WEBHOOK_SECRET and LINQ_ALLOWED_SENDERS to enable iMessage.');
  const server = createServer(async (req, res) => {
    try {
      const path = req.url.split('?')[0];
      if (onboarding && (path === '/connect/instagram' || path.startsWith('/connect/instagram/'))) {
        await onboarding.handler(req, res);
        return;
      }
      if (!linq || req.method !== 'POST' || path !== '/webhooks/linq') {
        res.writeHead(404).end();
        return;
      }
      const raw = await readLimited(req, 256 * 1024);
      if (!verifySignature(env.LINQ_WEBHOOK_SECRET, req.headers, raw)) {
        res.writeHead(401).end();
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        res.writeHead(400).end();
        return;
      }
      const msg = parseInbound(parsed, senders, env.LINQ_LINE);
      if (!msg) {
        res.writeHead(204).end();
        return;
      }
      await persistInbound(msg, studio, linq);
      res.writeHead(204).end();
    } catch (error) {
      // 5xx requests are retried by Linq. App commits use the inbound resource id.
      const status = error.status === 413 || error.status === 422 ? error.status : 503;
      res.writeHead(status).end();
      console.error('Inbound message could not be saved (HTTP ' + status + ').');
    }
  });
  return server.listen(Number(env.RUNNER_PORT || 8788), env.RUNNER_HOST || '127.0.0.1');
}
