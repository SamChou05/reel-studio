import {
  clock,
  uid,
  make,
  changed,
  text,
  get,
  need,
  list,
  allRows,
  commit,
  bucket,
  profile,
  cleanURL,
  requireThat,
  newJob,
  sendNotice,
  publicRef,
  publicDraft,
  storeAttachment,
  digest,
} from './store.mjs';
import { explicitAccount, isAccountDirection } from './match.mjs';
import examplePlan from './example-plan.json';

export const EXAMPLE_MEDIA = 'example-reel.mp4';
export async function connection() {
  const [record, key] = await Promise.all([
    get('worker-connection', 'setting'),
    get('worker-key', 'setting'),
  ]);
  const value = record?.data || {};
  return {
    ...value,
    online: (!key || key.data.hash === value.pairHash) && clock() - (value.seen || 0) < 90000,
  };
}
const normalize = (s) =>
  String(s || '')
    .replace(/^@/, '')
    .toLowerCase();
export function publishingIdentity(account, worker) {
  if (!worker.online || account.platform !== 'instagram' || !account.handle) return null;
  const matches = (worker.publishingAccounts || []).filter(
    (item) =>
      item.platform === 'instagram' &&
      /^\d{1,32}$/.test(item.externalId) &&
      normalize(item.handle) === normalize(account.handle) &&
      (!account.externalId || item.externalId === account.externalId),
  );
  return matches.length === 1
    ? { platform: 'instagram', handle: normalize(matches[0].handle), externalId: matches[0].externalId }
    : null;
}
export function publishable(account, worker) {
  return Boolean(publishingIdentity(account, worker));
}
export async function snapshot() {
  const [accounts, references, drafts, worker] = await Promise.all([
    list('account'),
    list('reference'),
    list('draft'),
    connection(),
  ]);
  const messaging = Boolean(worker.online && worker.messaging);
  return {
    accounts: accounts.map((row) => ({ ...row.data, canPublish: publishable(row.data, worker) })),
    references: references.map(publicRef),
    drafts: drafts.map(publicDraft),
    worker: {
      online: worker.online,
      messaging,
      messagingLine:
        messaging &&
        typeof worker.messagingLine === 'string' &&
        /^\+[1-9]\d{6,14}$/.test(worker.messagingLine)
          ? worker.messagingLine
          : null,
      renderHost: ['mac', 'server'].includes(worker.renderHost) ? worker.renderHost : null,
      lastSeen: worker.seen || null,
      instagramConnectAvailable: !!(worker.online && worker.instagramConnectUrl),
      instagramConnectOnMac:
        !!worker.instagramConnectUrl && new URL(worker.instagramConnectUrl).hostname === '127.0.0.1',
      publishingAccounts: (worker.publishingAccounts || []).map(({ platform, handle, externalId }) => ({
        platform,
        handle,
        externalId,
      })),
    },
    exampleAvailable: !references.some((row) => row.id === 'ref_example'),
  };
}
export function buildDraft(ref, account) {
  const d = make('draft', {
    id: uid('draft'),
    refId: ref.id,
    accountId: account.id,
    title: '',
    caption: '',
    trimStart: 0,
    trimEnd: 0,
    sourceDuration: 0,
    duration: 0,
    status: 'queued',
    mediaId: null,
    plan: null,
    message: 'Waiting for the render worker.',
    createdAt: clock(),
    postUrl: null,
  });
  return [d, newJob('render', ref.id, d.id)];
}
export async function newReference(input, source) {
  const note = text(input.note, 4000),
    url = cleanURL(text(input.url, 3000)),
    chatId = source === 'imessage' ? text(input.chatId, 200) : null;
  const eventId = source === 'imessage' ? text(input.eventId, 220) : null;
  if (source === 'imessage')
    requireThat(chatId && eventId, 400, 'Message and chat identifiers are required.');
  const receiptId = eventId ? 'event_' + (await digest(eventId)) : null;
  const existing = receiptId ? await get(receiptId, 'event') : null;
  if (existing) return { id: existing.data.refId, duplicate: true };
  const issues = {
    too_large: 'This clip exceeds 25 MB. Send a shorter video or describe the format.',
    unsupported: 'Send an MP4, MOV, or WebM video, a Reel link, or a description of the format.',
    expired: 'This attachment has expired. Send the video again or describe its format.',
  };
  let attachmentIssue =
    source === 'imessage' && Object.hasOwn(issues, input.attachmentIssue)
      ? issues[input.attachmentIssue]
      : '';
  requireThat(
    url || note || input.file?.size || attachmentIssue,
    400,
    'Add a reel link, a clip or a short creative brief.',
  );
  const accounts = (await list('account')).map((r) => r.data);
  const pick = text(input.accountId, 100);
  const target = pick ? (await need(pick, 'account')).data : explicitAccount(note, accounts);
  let attachmentId;
  try {
    attachmentId = await storeAttachment(input.file);
  } catch (e) {
    if (source !== 'imessage' || ![400, 413, 415].includes(e.status)) throw e;
    attachmentIssue = e.status === 413 ? issues.too_large : issues.unsupported;
  }
  try {
    const thread =
      source === 'imessage'
        ? await allRows(
            `SELECT * FROM studio_records
             WHERE kind='reference' AND state IN ('received','needs_source','needs_review')
               AND json_extract(value,'$.chatId')=?
             ORDER BY updated DESC,id`,
            [chatId],
          )
        : [];
    const direction =
      source === 'imessage' &&
      !url &&
      !attachmentId &&
      !attachmentIssue &&
      target &&
      isAccountDirection(note, target);
    if (direction) {
      const pending = thread.filter(
        (r) => !r.data.accountId && ['received', 'needs_review', 'needs_source'].includes(r.data.status),
      );
      if (pending.length) {
        const prev = pending[0],
          extra = receiptId ? [make('event', { id: receiptId, refId: prev.id })] : [];
        if (pending.length !== 1) {
          await commit(
            ...extra,
            ...sendNotice(
              prev.data,
              null,
              'There are several unassigned references. Open References and select the one for ' +
                target.name +
                '.',
            ),
          );
        } else if (prev.data.status === 'needs_review') {
          const ref = changed(prev, {
            status: 'assigned',
            accountId: target.id,
            suggestion: null,
            message: 'Assigned to ' + target.name + '.',
          });
          await commit(ref, ...buildDraft(ref.data, target), ...extra);
        } else {
          const ref = changed(prev, { accountId: target.id });
          await commit(
            ref,
            ...extra,
            ...(prev.data.status === 'needs_source'
              ? sendNotice(
                  ref.data,
                  null,
                  'I have the account. Send the clip or describe its format for ' + target.name + '.',
                  { refStatus: 'needs_source' },
                )
              : []),
          );
        }
        return { id: prev.id };
      }
    }
    const waiting = direction
      ? []
      : thread.filter((r) => r.data.status === 'needs_source' && (!url || r.data.awaitingFirstReference));
    let ref;
    if (waiting.length === 1 && (url || attachmentId || note || attachmentIssue)) {
      ref = changed(waiting[0], {
        url: url || waiting[0].data.url,
        awaitingFirstReference: false,
        note: [waiting[0].data.note, note].filter(Boolean).join('\n').slice(-5000),
        attachmentId: attachmentId || waiting[0].data.attachmentId,
        accountId: target?.id || waiting[0].data.accountId,
        status: 'received',
        message: 'Analyzing the new information.',
      });
    } else {
      ref = make('reference', {
        id: uid('ref'),
        url,
        note,
        source,
        chatId,
        createdAt: clock(),
        status: 'received',
        accountId: target?.id || null,
        attachmentId,
        suggestion: null,
        message: 'Waiting for reference analysis.',
      });
    }
    const extra = receiptId ? [make('event', { id: receiptId, refId: ref.id })] : [];
    if (direction) {
      const prompt = 'Send a reel link, video, or creative brief for ' + target.name + '.';
      ref = changed(ref, { status: 'needs_source', awaitingFirstReference: true, message: prompt });
      await commit(ref, ...sendNotice(ref.data, null, prompt, { refStatus: 'needs_source' }), ...extra);
    } else if (attachmentIssue && !url) {
      ref = changed(ref, { status: 'needs_source', message: attachmentIssue });
      await commit(
        ref,
        ...sendNotice(ref.data, null, attachmentIssue, { refStatus: 'needs_source' }),
        ...extra,
      );
    } else await commit(ref, newJob('analyze', ref.id), ...extra);
    return { id: ref.id };
  } catch (err) {
    if (attachmentId) await bucket().delete(attachmentId);
    const duplicate = receiptId ? await get(receiptId, 'event') : null;
    if (duplicate) return { id: duplicate.data.refId, duplicate: true };
    throw err;
  }
}
export async function updateReference(id, input) {
  const r = await need(id, 'reference');
  requireThat(
    ['needs_source', 'needs_review'].includes(r.data.status),
    409,
    'This reference is already in production.',
  );
  const file = await storeAttachment(input.file);
  const note = text(input.note, 4000);
  requireThat(file || note, 400, 'Attach a video or add details about the format.');
  try {
    await commit(
      changed(r, {
        note: note || r.data.note,
        attachmentId: file || r.data.attachmentId,
        status: 'received',
        suggestion: null,
        message: 'Waiting for analysis.',
      }),
      newJob('analyze', id),
    );
  } catch (e) {
    if (file) await bucket().delete(file);
    throw e;
  }
  return { id };
}
export async function assign(id, input) {
  const r = await need(id, 'reference');
  requireThat(
    r.data.status === 'needs_review',
    409,
    'This reference already has a destination or needs more information.',
  );
  const isNew = !!input.newAccount;
  const a = isNew
    ? make('account', { ...profile(input.newAccount), id: uid('acct'), createdAt: clock() })
    : await need(text(input.accountId, 100), 'account');
  const record = changed(r, { accountId: a.id, status: 'assigned', message: 'Account selected.' });
  const [draft, job] = buildDraft(record.data, a.data);
  await commit(record, ...(isNew ? [a] : []), draft, job);
  return { id: draft.id };
}
export async function editDraft(id, input) {
  const d = await need(id, 'draft'),
    v = d.data;
  requireThat(Number(input.revision) === d.version, 409, 'A newer draft exists. Refresh before editing.');
  requireThat(
    ['ready', 'publish_failed'].includes(v.status) && v.plan && !v.uncertain,
    409,
    'Wait for a finished draft before editing.',
  );
  const title = 'title' in input ? text(input.title, 120) : v.title,
    caption = 'caption' in input ? text(input.caption, 2200) : v.caption;
  const start = Number(input.trimStart ?? v.trimStart),
    end = Number(input.trimEnd ?? v.trimEnd);
  requireThat(title, 400, 'Enter an opening title.');
  requireThat(
    Number.isFinite(start + end) && Math.min(start, end) >= 0 && start + end <= v.sourceDuration - 1,
    400,
    'Leave at least one second of video after trimming.',
  );
  const render = title !== v.title || start !== v.trimStart || end !== v.trimEnd;
  if (!render && caption === v.caption) return { id };
  await commit(
    changed(d, {
      title,
      caption,
      trimStart: start,
      trimEnd: end,
      status: render ? 'queued' : 'ready',
      message: render ? 'Rendering the revised video.' : '',
      uncertain: false,
    }),
    ...(render ? [newJob('render', v.refId, id)] : []),
  );
  return { id };
}
export async function queuePublish(id, input) {
  const d = await need(id, 'draft'),
    v = d.data;
  requireThat(
    Number(input.revision) === d.version &&
      ['ready', 'publish_failed'].includes(v.status) &&
      !v.uncertain &&
      v.mediaId,
    409,
    'Refresh and review the latest finished video before publishing.',
  );
  const a = await need(v.accountId, 'account'),
    w = await connection();
  const target = publishingIdentity(a.data, w);
  requireThat(
    target,
    409,
    'Connect this Instagram professional account and bring the publishing worker online.',
  );
  if (input.targetHandle)
    requireThat(
      normalize(input.targetHandle) === target.handle,
      409,
      'This Instagram destination changed. Review the account again.',
    );
  if (input.targetId)
    requireThat(
      input.targetId === target.externalId,
      409,
      'This Instagram destination changed. Review the account again.',
    );
  // Capture the destination shown at approval before another tab can edit the profile.
  const approval = newJob('publish', v.refId, id, { publishTarget: target });
  await commit(
    changed(d, { status: 'publishing', message: 'Submitting your reviewed video to Instagram.' }),
    approval,
    ...(a.data.externalId ? [] : [changed(a, { externalId: target.externalId })]),
  );
  return { id };
}
export async function retryDraft(id, input) {
  const d = await need(id, 'draft');
  requireThat(
    Number(input.revision) === d.version && d.data.status === 'failed',
    409,
    'Only a failed render can be retried here.',
  );
  await commit(
    changed(d, { status: 'queued', message: 'Waiting for another render.' }),
    newJob('render', d.data.refId, id),
  );
  return { id };
}
export async function loadExample() {
  if (await get('ref_example', 'reference')) return { id: 'draft_example' };
  const account = make('account', {
    id: 'acct_example',
    name: 'Coffee Counter',
    handle: 'coffeecounter',
    platform: 'instagram',
    about: 'Dry office comedy from the perspective of the break room coffee machine.',
    tone: 'Deadpan workplace interviews.',
    createdAt: clock(),
  });
  const ref = make('reference', {
    id: 'ref_example',
    url: '',
    note: 'Adapt a deadpan street interview into an exit interview for an office coffee machine.',
    source: 'app',
    chatId: null,
    createdAt: clock(),
    accountId: account.id,
    status: 'assigned',
    attachmentId: null,
    suggestion: null,
    message: 'Example brief',
    analysis: {
      mode: 'brief',
      summary: 'An ordinary subject gives a deadpan interview.',
      keywords: ['interview', 'comedy'],
      sourceAvailable: false,
    },
  });
  const draft = make('draft', {
    id: 'draft_example',
    refId: ref.id,
    accountId: account.id,
    title: examplePlan.title,
    caption: examplePlan.caption,
    trimStart: 0,
    trimEnd: 0,
    duration: examplePlan.duration,
    sourceDuration: examplePlan.duration,
    plan: examplePlan,
    status: 'ready',
    mediaId: EXAMPLE_MEDIA,
    message: 'Example generated with ChatGPT Pro.',
    createdAt: clock(),
    postUrl: null,
  });
  try {
    await commit(account, ref, draft);
  } catch (e) {
    if (!(await get(ref.id, 'reference'))) throw e;
  }
  return { id: draft.id };
}
