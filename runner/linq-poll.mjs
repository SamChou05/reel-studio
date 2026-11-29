import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseInbound, persistInbound } from './linq.mjs';

const overlap = 2 * 60 * 1000;
const normalize = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
const validId = (value) => typeof value === 'string' && /^[a-z0-9_-]{1,160}$/i.test(value);

async function* pageItems(get, key) {
  const used = new Set();
  let cursor;
  do {
    const page = await get(cursor);
    if (!Array.isArray(page?.[key])) throw new Error('Unexpected Linq list response.');
    yield* page[key];
    cursor = page.next_cursor;
    if (cursor != null && (typeof cursor !== 'string' || !cursor || used.has(cursor)))
      throw new Error('Invalid Linq pagination cursor.');
    if (cursor) used.add(cursor);
  } while (cursor);
}

function directParticipant(chat, line, sender) {
  if (chat?.is_group !== false || !validId(chat.id) || !Array.isArray(chat.handles)) return false;
  const handles = chat.handles.filter(
    (h) => h && !h.left_at && h.status !== 'removed' && h.status !== 'left',
  );
  return (
    handles.some((h) => normalize(h.handle) === line && h.is_me !== false) &&
    handles.some((h) => normalize(h.handle) === sender && h.is_me !== true) &&
    handles.every((h) => [sender, line].includes(normalize(h.handle)))
  );
}

export async function createLinqPoller({ env, stateDir, studio, linq, now = Date.now }) {
  const line = normalize(env.LINQ_LINE);
  const senders = new Set(
    String(env.LINQ_ALLOWED_SENDERS || '')
      .split(',')
      .map(normalize)
      .filter(Boolean),
  );
  if (!/^\+[1-9]\d{6,14}$/.test(line) || !senders.size || senders.has(line))
    throw new Error('Linq polling requires an E.164 LINQ_LINE and separate LINQ_ALLOWED_SENDERS.');
  const started = env.LINQ_START_AT ? Date.parse(env.LINQ_START_AT) : now();
  if (!Number.isFinite(started) || started > now() + 300000)
    throw new Error('LINQ_START_AT must be a valid enrollment timestamp.');
  const name = createHash('sha256')
    .update(JSON.stringify([line, ...[...senders].sort()]))
    .digest('hex');
  await mkdir(stateDir, { mode: 0o700, recursive: true });
  const file = join(stateDir, 'linq-poll-' + name + '.json');
  let state;
  try {
    state = JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (!state) {
    state = { enrolledAt: started, lastComplete: started, seen: {} };
    // Record enrollment even if the first authenticated request is temporarily unavailable.
    await writeFile(file, JSON.stringify(state), { mode: 0o600, flag: 'wx', flush: true });
  }
  if (!Number.isFinite(state.lastComplete) || !Number.isFinite(state.enrolledAt) || !state.seen)
    throw new Error('Invalid Linq polling checkpoint.');
  let healthy = false,
    stopped = false,
    timer,
    busy;
  async function scan() {
    const until = now(),
      since = Math.max(state.enrolledAt, state.lastComplete - overlap);
    const candidates = new Map(),
      chatsSeen = new Set();
    for (const sender of senders) {
      for await (const chat of pageItems((c) => linq.listChats(line, sender, c), 'chats')) {
        if (chatsSeen.has(chat?.id) || !directParticipant(chat, line, sender)) continue;
        chatsSeen.add(chat.id);
        // The list API has no created-after or sort parameter. Inspect every cursor;
        // only records within the replay window reach the studio.
        for await (const m of pageItems((c) => linq.listMessages(chat.id, c), 'messages')) {
          const timestamp = Date.parse(m?.created_at);
          if (
            !Number.isFinite(timestamp) ||
            timestamp < since ||
            timestamp > until ||
            m.chat_id !== chat.id ||
            m.is_from_me !== false ||
            m.from_handle?.is_me === true ||
            !validId(m.id) ||
            Object.hasOwn(state.seen, m.id)
          )
            continue;
          const from = normalize(m.from_handle?.handle || m.from || sender);
          if (from !== sender) continue;
          const matched = parseInbound(
            {
              api_version: 'v3',
              event_type: 'message.received',
              data: {
                chat_id: chat.id,
                is_group: false,
                is_from_me: false,
                from_handle: { handle: from },
                recipient_handle: { handle: line },
                message: m,
              },
            },
            senders,
            line,
          );
          if (matched) candidates.set(m.id, { id: m.id, timestamp, msg: matched });
        }
      }
    }
    const seen = Object.fromEntries(Object.entries(state.seen).filter(([, time]) => time >= until - overlap));
    for (const { id, timestamp, msg } of [...candidates.values()].sort(
      (a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id),
    )) {
      await persistInbound(msg, studio, linq);
      if (timestamp >= until - overlap) seen[id] = timestamp;
    }
    const next = { enrolledAt: state.enrolledAt, lastComplete: until, seen };
    const tmp = file + '.' + randomUUID();
    await writeFile(tmp, JSON.stringify(next), { mode: 0o600, flush: true });
    await rename(tmp, file);
    state = next;
  }
  function pollOnce() {
    busy ??= scan()
      .then(
        () => {
          healthy = true;
        },
        (error) => {
          healthy = false;
          throw error;
        },
      )
      .finally(() => {
        busy = undefined;
      });
    return busy;
  }
  async function schedule(failures = 0) {
    if (stopped) return;
    try {
      await pollOnce();
      failures = 0;
    } catch (error) {
      failures++;
      console.error('iMessage polling unavailable: ' + error.message);
    }
    if (!stopped)
      timer = setTimeout(() => schedule(failures), Math.min(120000, 15000 * 2 ** Math.min(failures, 3)));
  }
  return {
    pollOnce,
    start: () => {
      void schedule();
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
    get healthy() {
      return healthy;
    },
  };
}
