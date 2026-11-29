import { allRows, changed, clock, commit, digest, get, make, newJob, sendNotice } from './store.mjs';

const day = 86400000;
const stopWords = new Set(
  'a an the it that this these those on of with and or but to for from in into as one ones earlier later last newest latest original previous current first second draft drafts video videos reel reels cut cuts recut redo remake revise revision version versions make edit change please can could would want you your my our account profile channel future all every keep like about use style look more less faster slower audio music pixel text title caption sound pacing graphics how does do what why work works is are get show inside explainer'.split(
    ' ',
  ),
);
const normalize = (value) =>
  String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .trim();
const terms = (value) =>
  new Set(
    (normalize(value).match(/[\p{L}\p{N}]+/gu) || [])
      .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
      .filter((w) => w.length > 1 && !stopWords.has(w)),
  );
const trimText = (value) =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
const isNew = /^(?:new (?:request|brief|reference)|start a new brief)\s*[:—-]/i;
const creative =
  /\b(?:look|styl\w*|pixel\w*|visual\w*|animat\w*|palette|colou?r\w*|audio|sound\w*|beat\w*|music|narrat\w*|voice\w*|tempo|speed|pacing|fast\w*|slow\w*|story\w*|hook|intro|outro|open\w*|end\w*|cut\w*|length|short\w*|long\w*|title\w*|caption\w*|text|subtitle\w*|camera|sync\w*|feel|timing|fun\w*|playful|mov\w*|transition\w*|framing|tone)\b/i;

function feedbackIntent(note) {
  const n = normalize(note);
  if (!n || isNew.test(n) || /^\s*(?:what|why|when|which|who)\b/i.test(n)) return null;
  const clearRevision =
    /\b(?:revise|recut|remake|redo|re-edit|reedit|rework|recutting)\b/.test(n) ||
    /\b(?:another|new|different) (?:cut|version) (?:of|for)\b/.test(n) ||
    /\b(?:edit|change|update|tighten|shorten|lengthen|make)\b.{0,45}\b(?:this|that|the|last|previous)\b.{0,35}\b(?:draft|cut|version|one)\b/.test(
      n,
    );
  if (clearRevision && (creative.test(n) || /\b(?:instead|again|different|another|with|without)\b/.test(n)))
    return 'revise';
  const future =
    /\b(?:for (?:all|every|upcoming|future) (?:of )?(?:(?:my|our|the) )?(?:videos?|drafts?|reels?|cuts?|posts?)|from now on|going forward|in (?:the )?future|remember (?:that |to |this )?|(?:as|our|my) (?:an? |the )?default|on this account.{0,60}(?:always|never)|(?:always|never).{0,90}(?:on|for) this (?:account|channel|profile))\b/.test(
      n,
    );
  return future && creative.test(n) ? 'memory' : null;
}

// Only a successful iMessage notification for the exact media currently on a finished draft
// makes it eligible. Failed, queued, skipped stale-media, app-only and foreign-chat items stay out.
async function deliveredDrafts(chatId, sentAt) {
  const rows = await allRows(
    `SELECT d.* FROM studio_records d
    JOIN studio_records r ON r.id=json_extract(d.value,'$.refId') AND r.kind='reference'
    JOIN studio_records n ON n.kind='job' AND n.state='done' AND json_extract(n.value,'$.type')='notify'
      AND json_extract(n.value,'$.draftId')=d.id AND json_extract(n.value,'$.refId')=r.id
      AND json_extract(n.value,'$.expectedMedia')=json_extract(d.value,'$.mediaId')
    WHERE d.kind='draft' AND d.state IN ('ready','published','publish_failed')
      AND json_extract(r.value,'$.source')='imessage' AND json_extract(r.value,'$.chatId')=?
      AND json_extract(r.value,'$.accountId')=json_extract(d.value,'$.accountId')
      AND json_extract(n.value,'$.attempts')>0 AND json_extract(n.value,'$.createdAt')<=?
      AND n.updated BETWEEN ? AND ? GROUP BY d.id ORDER BY max(n.updated) DESC,d.id LIMIT 90`,
    [chatId, sentAt, sentAt - 30 * day, sentAt + 1000],
  );
  const grouped = new Map(),
    byId = new Map(rows.map((d) => [d.id, d]));
  for (const draft of rows) {
    if (!draft.data.plan || !draft.data.mediaId || draft.data.uncertain) continue;
    let root = draft;
    const seen = new Set([draft.id]);
    while (root.data.parentId && !seen.has(root.data.parentId) && seen.size < 32) {
      const parent = byId.get(root.data.parentId) || (await get(root.data.parentId, 'draft'));
      if (!parent || parent.data.refId !== draft.data.refId || parent.data.accountId !== draft.data.accountId)
        break;
      byId.set(parent.id, parent);
      seen.add(parent.id);
      root = parent;
    }
    if (!grouped.has(root.id)) grouped.set(root.id, draft);
  }
  return [...grouped.values()];
}
function exactTitle(row, note) {
  const title = normalize(row.data.title);
  return title.length >= 9 && normalize(note).includes(title);
}
function select(rows, note, mode, accountTarget, fromPending = false) {
  const candidates = rows.filter((d) => !accountTarget || d.data.accountId === accountTarget.id);
  const words = terms(note);
  if (
    mode === 'revise' &&
    (/\b(?:revise|redo|recut|remake)\s+(?:both|all)\b/i.test(note) || (words.has('gpu') && words.has('cpu')))
  )
    return { choices: candidates };
  const exact = candidates.filter((d) => exactTitle(d, note));
  const mentions = candidates.filter((d) =>
    [...terms(d.data.direction + ' ' + d.data.title)].some((t) => words.has(t)),
  );
  const namedTopic =
    normalize(note).match(
      /\b(?:this|that|the|my|our)\s+([\p{L}\p{N}-]+(?:\s+[\p{L}\p{N}-]+){0,2})\s+(?:draft|cut|version|one)\b/u,
    )?.[1] || '';
  if (!accountTarget && /(?:^|\s)@[\w.-]+/.test(note)) return { choices: [] };
  const targetWords = terms(namedTopic);
  if (
    targetWords.size &&
    !candidates.some((d) => [...targetWords].some((w) => terms(d.data.title + ' ' + d.data.direction).has(w)))
  )
    return { choices: [] };
  if (exact.length === 1) return { chosen: exact[0], named: true };
  if (mentions.length === 1) return { chosen: mentions[0], named: true };
  if (fromPending && !accountTarget && !exact.length && !mentions.length) return { choices: candidates };
  if (mode === 'memory' && candidates.length && new Set(candidates.map((d) => d.data.accountId)).size === 1)
    return { chosen: candidates[0], named: !!accountTarget };
  if (
    !mentions.length &&
    candidates.length &&
    /\b(?:most recent|latest|last delivered) (?:draft|cut|video|one)\b/i.test(note)
  )
    return { chosen: candidates[0], named: true };
  if (candidates.length === 1) return { chosen: candidates[0], named: !!accountTarget };
  return { choices: mentions.length ? mentions : candidates };
}
async function noteWithReceipt(ref, receiptId, message, extra = []) {
  const notice = sendNotice(ref.data, null, message)[0];
  await commit(make('event', { id: receiptId, refId: ref.id }), ...extra, ...(notice ? [notice] : []));
  return { id: ref.id, ...(notice ? { ack: { id: notice.id, text: message } } : {}) };
}

export async function routeDraftFeedback({ chatId, receiptId, sentAt, note, target, active, buildDrafts }) {
  if (!chatId || !receiptId || !note || isNew.test(note)) return null;
  const intent = feedbackIntent(note);
  const pendingId = 'feedback_chat_' + (await digest(chatId));
  const pending = await get(pendingId, 'draft_feedback');
  const livePending =
    pending?.data.status === 'waiting' && sentAt >= pending.data.at && sentAt <= pending.data.expiresAt;
  const simpleChoice =
    !intent &&
    livePending &&
    !active &&
    note.length < 140 &&
    !/^\s*(?:send|new|make|create|why|how|what|use this reference)\b/i.test(note);
  if (!intent && !simpleChoice) return null;
  if (simpleChoice) {
    const newer = await allRows(
      `SELECT * FROM studio_records WHERE kind='reference' AND
      json_extract(value,'$.chatId')=? AND COALESCE(json_extract(value,'$.firstMessageAt'),json_extract(value,'$.createdAt'),0)>?
      LIMIT 1`,
      [chatId, pending.data.at],
    );
    if (newer.length) return null;
  }
  const mode = intent || pending.data.mode;
  const direction = intent ? note : pending.data.direction;
  let candidates = await deliveredDrafts(chatId, sentAt);
  if (simpleChoice) candidates = candidates.filter((d) => pending.data.candidates.includes(d.id));
  const selection = select(candidates, note, mode, target, simpleChoice);
  const draft = selection.chosen;
  // An unfinished newer brief retains follow-up bubbles unless an earlier finished draft is named.
  if (active && (!draft || !selection.named)) return null;
  if (!candidates.length) {
    if (active || !intent) return null;
    const [priorRef] = await allRows(
      `SELECT * FROM studio_records WHERE kind='reference' AND
      json_extract(value,'$.source')='imessage' AND json_extract(value,'$.chatId')=? AND
      COALESCE(json_extract(value,'$.firstMessageAt'),json_extract(value,'$.createdAt'),0)<=?
      ORDER BY updated DESC LIMIT 1`,
      [chatId, sentAt],
    );
    return priorRef
      ? noteWithReceipt(
          priorRef,
          receiptId,
          'I could not find a finished draft I sent in this conversation. Open the intended draft in Studio to continue.',
        )
      : null;
  }
  const clear =
    pending && pending.data.status === 'waiting' ? [changed(pending, { status: 'resolved' })] : [];
  if (!draft) {
    const choices = selection.choices || [];
    if (
      simpleChoice &&
      !choices.some((d) => [...terms(note)].some((t) => terms(d.data.title + ' ' + d.data.direction).has(t)))
    )
      return null;
    const ref = await get((choices[0] || candidates[0]).data.refId, 'reference');
    if (!ref || ref.data.chatId !== chatId) return null;
    if (!choices.length)
      return noteWithReceipt(
        ref,
        receiptId,
        'I could not match that request to a finished draft in this conversation. Open the intended draft in Studio to continue.',
        clear,
      );
    const options = choices
      .slice(0, 6)
      .map((d) => '“' + trimText(d.data.title || d.data.direction).slice(0, 65) + '”');
    const message =
      (mode === 'memory' ? 'Which draft’s account should learn this? ' : 'Which draft should I revise? ') +
      options.join(' or ') +
      '. Reply with its title or topic.';
    const fields = {
      id: pendingId,
      status: 'waiting',
      mode,
      direction,
      candidates: choices.slice(0, 6).map((d) => d.id),
      at: sentAt,
      expiresAt: sentAt + 30 * 60000,
    };
    return noteWithReceipt(ref, receiptId, message, [
      pending ? changed(pending, fields) : make('draft_feedback', fields),
    ]);
  }
  const [ref, account] = await Promise.all([
    get(draft.data.refId, 'reference'),
    get(draft.data.accountId, 'account'),
  ]);
  if (!ref || !account || ref.data.chatId !== chatId || ref.data.accountId !== account.id) return null;
  if (mode === 'memory') {
    const learn = newJob('learn', ref.id, draft.id, {
      accountId: account.id,
      learning: {
        eventId: 'imessage-' + receiptId,
        kind: 'feedback',
        feedback: direction.slice(0, 2400),
        at: sentAt,
      },
    });
    return noteWithReceipt(
      ref,
      receiptId,
      'I’ll review that preference for ' +
        account.data.name +
        '. You can review its creative memory in Accounts.',
      [...clear, learn],
    );
  }
  const cutId = 'draft_' + (await digest(draft.id + ':' + receiptId)).slice(0, 36);
  const rows = buildDrafts(
    { ...ref.data, variants: [draft.data.direction || draft.data.title] },
    account.data,
    { id: cutId, parentId: draft.id, revisionDirection: direction.slice(0, 1200) },
  );
  return noteWithReceipt(
    ref,
    receiptId,
    'I’ll make another cut of “' + trimText(draft.data.title).slice(0, 80) + '” with that direction.',
    [...clear, changed(draft, { latestCutId: cutId }), ...rows],
  );
}
