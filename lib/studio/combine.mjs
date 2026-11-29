import { list, need, commit, changed, clock, digest, get, make, newJob, requireThat } from './store.mjs';

const pending = (row) => ['needs_review', 'needs_source'].includes(row.data.status);

// Older versions stored each bubble separately. Only offer to join consecutive
// unassigned text notes immediately following a shared link in the same chat.
export function followupsByReference(rows) {
  const active = new Map(),
    groups = new Map();
  for (const row of [...rows].sort(
    (a, b) => a.data.createdAt - b.data.createdAt || a.id.localeCompare(b.id),
  )) {
    const v = row.data;
    if (!v.chatId || v.source !== 'imessage') continue;
    if (v.turns || v.combinedInto || !pending(row) || v.accountId || v.attachmentId) {
      active.delete(v.chatId);
      continue;
    }
    if (v.url) {
      active.set(v.chatId, row);
      continue;
    }
    const anchor = active.get(v.chatId);
    if (anchor && v.note && v.createdAt - anchor.data.createdAt <= 120000) {
      const notes = groups.get(anchor.id) || [];
      notes.push(row);
      groups.set(anchor.id, notes);
    }
  }
  return groups;
}

export async function combineFollowups(id, expected) {
  const ref = await need(id, 'reference');
  if (ref.data.combinedIds?.length) return { id };
  const notes = followupsByReference(await list('reference')).get(id) || [];
  requireThat(
    notes.length &&
      Array.isArray(expected) &&
      expected.length === notes.length &&
      notes.every((n) => expected.includes(n.id)),
    409,
    'These messages changed. Review the reference again.',
  );
  const turns = [ref, ...notes].map((r) => ({
    id: r.id,
    at: r.data.createdAt,
    note: r.data.note || '',
  }));
  const chatKey = 'chat_' + (await digest(ref.data.chatId));
  const chat = await get(chatKey, 'chat');
  const cursor = !chat
    ? make('chat', { id: chatKey, activeRefId: id })
    : [id, ...expected].includes(chat.data.activeRefId)
      ? changed(chat, { activeRefId: id })
      : null;
  const version = (ref.data.briefVersion || 0) + 1;
  await commit(
    changed(ref, {
      turns,
      combinedIds: expected,
      briefVersion: version,
      quietUntil: 0,
      firstMessageAt: turns[0].at,
      lastMessageAt: turns.at(-1).at,
      note: turns
        .map((t) => t.note)
        .filter(Boolean)
        .join('\n')
        .slice(0, 12000),
      suggestion: null,
      analysis: null,
      variants: [],
      status: 'received',
      message: 'Inspecting the Reel with your follow-up directions.',
    }),
    ...notes.map((n) =>
      changed(n, {
        status: 'combined',
        combinedInto: id,
        suggestion: null,
        message: 'Included with the original Reel.',
      }),
    ),
    newJob('analyze', id, null, { briefVersion: version, notBefore: clock() }),
    ...(cursor ? [cursor] : []),
  );
  return { id };
}
