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
  commitTextApproval,
  bucket,
  profile,
  cleanURL,
  requireThat,
  newJob,
  sendNotice,
  publicRef,
  publicDraft,
  instagramPublishIssue,
  storeAttachment,
  digest,
} from './store.mjs';
import {
  explicitAccount,
  isAccountDirection,
  suggestionReply,
  suggestionInstruction,
} from './match.mjs';
import examplePlan from './example-plan.json';
import { followupsByReference } from './combine.mjs';
import { sourceQuestion, sourceAnswer } from './source-question.mjs';
import { routeDraftFeedback } from './draft-feedback.mjs';
import { isTrainingAccount, trainingTitle } from '../../runner/media/model-training-topic.mjs';
import { trainingSoundtracks } from '../../runner/media/training-soundtracks.mjs';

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
  const groups = followupsByReference(references);
  return {
    accounts: accounts.map((row) => ({ ...row.data, canPublish: publishable(row.data, worker) })),
    references: references.map((r) => ({
      ...publicRef(r),
      ...(groups.has(r.id)
        ? { followups: groups.get(r.id).map((n) => ({ id: n.id, note: n.data.note })) }
        : {}),
    })),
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
export function buildDrafts(ref, account, cut = {}, feedback = cut.revisionDirection || ref.note || '') {
  const versions = ref.variants?.length ? ref.variants : [''];
  return versions.flatMap((direction, index) => {
    const draft = make('draft', {
      id: cut.id || uid('draft'),
      ...cut,
      refId: ref.id,
      accountId: account.id,
      direction,
      title: direction,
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
    const learning =
      index === 0 && feedback.trim()
        ? [
            newJob('learn', ref.id, draft.id, {
              accountId: account.id,
              learning: {
                eventId: cut.parentId ? 'cut-' + draft.id : cut.studioAdaptation ? 'adapt-' + draft.id : 'brief-' + ref.id,
                kind: cut.parentId ? 'feedback' : 'creation',
                feedback: feedback.slice(0, 2400),
                at: clock(),
              },
            }),
          ]
        : [];
    return [draft, ...learning, newJob('render', ref.id, draft.id, { accountId: account.id })];
  });
}

async function acceptTextSuggestion(thread, receiptId, reply) {
  const pending = thread.filter((reference) => reference.data.status === 'needs_review');
  const reference = pending[0] || thread[0];
  const receipt = make('event', { id: receiptId, refId: reference?.id || null });
  const suggestion = reference?.data.suggestion;
  let clarification;
  if (pending.length > 1)
    clarification =
      'Several references are waiting. Open References and choose the one you want to draft.';
  else if (!pending.length)
    clarification = 'There is no account suggestion waiting in this conversation.';
  else if (!suggestion) clarification = 'Open this reference and select its destination account.';
  else {
    const expected = suggestion.accountId ? 'use' : 'create';
    // A generic yes can confirm only an existing destination with one open reference.
    const clear = reply === expected || (reply === 'yes' && expected === 'use' && thread.length === 1);
    if (clear) {
      const input = suggestion.accountId
        ? { accountId: suggestion.accountId }
        : { newAccount: suggestion };
      await assignReviewed(reference, input, receipt);
      return { id: reference.id };
    }
    clarification = suggestionInstruction(suggestion);
  }
  await commit(receipt, ...(reference ? sendNotice(reference.data, null, clarification) : []));
  return { id: reference?.id || null };
}

const quietPeriod = 30000;
const attachmentIssues = {
  too_large: 'This clip exceeds 25 MB. Send a shorter video or describe the format.',
  unsupported: 'Send an MP4, MOV, or WebM video, a Reel link, or a description of the format.',
  expired: 'This attachment has expired. Send the video again or describe its format.',
};

async function scheduleAnalysis(ref) {
  // Reuse a waiting job. A worker that already took an older version loses its lease.
  const active = await allRows(
    `SELECT * FROM studio_records WHERE kind='job' AND state IN ('queued','running')
    AND json_extract(value,'$.refId')=? AND json_extract(value,'$.type')='analyze' ORDER BY updated DESC`,
    [ref.id],
  );
  const fields = { notBefore: ref.data.quietUntil || 0, briefVersion: ref.data.briefVersion };
  const pending = active.find((job) => job.data.status === 'queued');
  const retired = active
    .filter((job) => job !== pending)
    .map((job) => changed(job, { status: 'superseded', lease: null, until: 0 }));
  return [...retired, pending ? changed(pending, fields) : newJob('analyze', ref.id, null, fields)];
}

async function settleIntake({
  input,
  source,
  note,
  url,
  chatId,
  eventId,
  receiptId,
  chatKey,
  target,
  attachmentId,
  issue,
  sentAt,
}) {
  if (receiptId) {
    const prior = await get(receiptId, 'event');
    if (prior) return { id: prior.data.refId, duplicate: true };
  }
  const now = clock();
  const chat = chatKey ? await get(chatKey, 'chat') : null;
  const thread = chatId
    ? await allRows(
        `SELECT * FROM studio_records WHERE kind='reference' AND state IN ('received','needs_source','needs_review')
    AND json_extract(value,'$.chatId')=? ORDER BY updated DESC,id`,
        [chatId],
      )
    : [];
  let active = chat ? thread.find((ref) => ref.id === chat.data.activeRefId) : thread[0];
  if (!url && !attachmentId && active?.data.firstMessageAt > sentAt) {
    active =
      thread
        .filter((item) => item.data.firstMessageAt <= sentAt)
        .sort((a, b) => b.data.firstMessageAt - a.data.firstMessageAt)[0] || active;
  }
  const question = chatId && !url && !attachmentId && !issue && sourceQuestion(note);
  if (question) {
    let linked;
    if (question !== 'access') {
      [linked] = await allRows(
        `SELECT * FROM studio_records WHERE kind='reference' AND json_extract(value,'$.chatId')=?
         AND json_extract(value,'$.analysis.mode') IN ('media','cover','metadata','link-preview')
         AND COALESCE(json_extract(value,'$.firstMessageAt'),json_extract(value,'$.createdAt'),0)<=?
         ORDER BY COALESCE(json_extract(value,'$.firstMessageAt'),json_extract(value,'$.createdAt'),updated) DESC,updated DESC,id LIMIT 1`,
        [chatId, sentAt],
      );
    }
    linked ||= active || (chat?.data.activeRefId && (await get(chat.data.activeRefId, 'reference')));
    const explanation = sourceAnswer(question, linked?.data);
    const receipt = make('event', { id: receiptId, refId: linked?.id || null });
    const notice = linked && sendNotice(linked.data, null, explanation)[0];
    await commit(receipt, ...(notice ? [notice] : []));
    return { id: linked?.id || null, ...(notice ? { ack: { id: notice.id, text: explanation } } : {}) };
  }
  const reply = chatId && !url && !attachmentId && !issue && suggestionReply(note);
  if (reply) return acceptTextSuggestion(thread, receiptId, reply);
  if (chatId && !url && !attachmentId && !issue) {
    const routed = await routeDraftFeedback({ chatId, receiptId, sentAt, note, target, active, buildDrafts });
    if (routed) return routed;
  }
  const targetOnly =
    chatId && !url && !attachmentId && !issue && target && isAccountDirection(note, target);
  const hasSource = Boolean(url || attachmentId);
  const newBrief = /^(?:new brief|new reference|new request|start a new brief)\s*[:—-]/i.test(note);
  const reversedStart =
    active?.data.source === 'imessage' &&
    !active.data.url &&
    !active.data.attachmentId &&
    active.data.status === 'received' &&
    active.data.quietUntil > now &&
    sentAt <= active.data.firstMessageAt;
  const replacement =
    active &&
    (active.data.awaitingFirstReference ||
      (attachmentId && active.data.status === 'needs_source') ||
      reversedStart);
  const targetStartsBrief = targetOnly && active?.data.accountId && active.data.status === 'received';
  const previous =
    active && !newBrief && !targetStartsBrief && (!hasSource || replacement) ? active : null;
  const refId = previous?.id || uid('ref');
  const receipt = receiptId ? make('event', { id: receiptId, refId }) : null;
  const cursor = chatKey
    ? chat
      ? changed(chat, { activeRefId: refId })
      : make('chat', { id: chatKey, activeRefId: refId })
    : null;
  const extra = [receipt, cursor].filter(Boolean);

  if (
    targetOnly &&
    previous?.data.status === 'needs_review' &&
    thread.filter((item) => item.data.status === 'needs_review').length === 1
  ) {
    const chosen = changed(previous, {
      accountId: target.id,
      status: 'assigned',
      suggestion: null,
      message: 'Assigned to ' + target.name + '.',
    });
    await commit(chosen, ...buildDrafts(chosen.data, target), ...extra);
    return { id: refId };
  }
  if (
    targetOnly &&
    thread.filter((item) => item.data.status === 'needs_review' && !item.data.accountId).length > 1
  ) {
    const latest = thread.find((item) => item.data.status === 'needs_review');
    await commit(
      make('event', { id: receiptId, refId: latest.id }),
      ...sendNotice(
        latest.data,
        null,
        'Several references are waiting. Open References and select the one for ' + target.name + '.',
      ),
    );
    return { id: latest.id };
  }
  const old = previous?.data || {};
  const oldTurns =
    old.turns || (old.note ? [{ id: 'old', at: old.createdAt || 0, note: old.note }] : []);
  const turns = [...oldTurns, { id: eventId || 'app', at: sentAt, note }]
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
    .slice(-80);
  const combined = turns
    .map((turn) => turn.note)
    .filter(Boolean)
    .join('\n')
    .slice(-12000);
  const fields = {
    id: refId,
    url: url || old.url || '',
    attachmentId: attachmentId || old.attachmentId || null,
    accountId: target?.id || old.accountId || null,
    note: combined,
    source,
    chatId,
    createdAt: old.createdAt || now,
    firstMessageAt: Math.min(old.firstMessageAt || sentAt, sentAt),
    turns,
    briefVersion: (old.briefVersion || 0) + 1,
    quietUntil: chatId ? now + quietPeriod : 0,
    status: 'received',
    suggestion: null,
    analysis:
      !hasSource && old.analysis?.mode === 'media' && old.analysis?.formatBlueprint?.beats?.length
        ? old.analysis
        : null,
    variants: [],
    awaitingFirstReference: false,
    message: chatId ? 'Collecting directions for this reference.' : 'Waiting for reference analysis.',
  };
  let warning = '';
  if (targetOnly && (!previous || previous.data.status === 'needs_source')) {
    fields.awaitingFirstReference = !fields.url && !fields.attachmentId;
    warning = 'Send the clip or describe the format for ' + target.name + '.';
  } else if (issue && !url) warning = issue;
  if (warning) {
    fields.status = 'needs_source';
    fields.message = warning;
  }
  const ref = previous ? changed(previous, fields) : make('reference', fields);
  const work = warning ? [] : await scheduleAnalysis(ref);
  let notice;
  if (warning) notice = sendNotice(ref.data, null, warning, { refStatus: 'needs_source' })[0];
  else if (chatId && !previous) {
    const what = hasSource ? 'your reference' : 'your brief';
    notice = sendNotice(
      ref.data,
      null,
      'I received ' +
        what +
        (target ? ' for ' + target.name : '') +
        '. Send any more directions in this chat. I’ll check what I can read from the source.',
    )[0];
  }
  if (notice) work.push(notice);
  await commit(ref, ...extra, ...work);
  return { id: ref.id, ...(notice ? { ack: { id: notice.id, text: notice.data.notice } } : {}) };
}

export async function newReference(input, source) {
  const note = text(input.note, 4000),
    url = cleanURL(text(input.url, 3000));
  const chatId = source === 'imessage' ? text(input.chatId, 200) : null;
  const eventId = source === 'imessage' ? text(input.eventId, 220) : null;
  if (source === 'imessage')
    requireThat(chatId && eventId, 400, 'Message and chat identifiers are required.');
  const receiptId = eventId ? 'event_' + (await digest(eventId)) : null;
  const chatKey = chatId ? 'chat_' + (await digest(chatId)) : null;
  if (receiptId) {
    const prior = await get(receiptId, 'event');
    if (prior) return { id: prior.data.refId, duplicate: true };
  }
  let issue =
    chatId && Object.hasOwn(attachmentIssues, input.attachmentIssue)
      ? attachmentIssues[input.attachmentIssue]
      : '';
  requireThat(
    url || note || input.file?.size || issue,
    400,
    'Add a reel link, a clip or a short creative brief.',
  );
  const pick = text(input.accountId, 100),
    accounts = (await list('account')).map((row) => row.data);
  const target = pick ? (await need(pick, 'account')).data : explicitAccount(note, accounts);
  let attachmentId;
  try {
    attachmentId = await storeAttachment(input.file);
  } catch (error) {
    if (!chatId || ![400, 413, 415].includes(error.status)) throw error;
    issue = error.status === 413 ? attachmentIssues.too_large : attachmentIssues.unsupported;
  }
  const provided = Date.parse(input.sentAt),
    now = clock();
  const sentAt = Number.isFinite(provided) && provided <= now + 300000 ? provided : now;
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const result = await settleIntake({
          input,
          source,
          note,
          url,
          chatId,
          eventId,
          receiptId,
          chatKey,
          target,
          attachmentId,
          issue,
          sentAt,
        });
        if (attachmentId && result.duplicate) await bucket().delete(attachmentId);
        return result;
      } catch (error) {
        if (!chatId || error.status !== 409 || attempt === 3) throw error;
      }
    }
  } catch (error) {
    if (attachmentId) await bucket().delete(attachmentId);
    throw error;
  }
}
export async function reinspectReference(id) {
  const row = await need(id, 'reference');
  requireThat(
    ['needs_source', 'needs_review'].includes(row.data.status) &&
      !row.data.accountId &&
      (row.data.url || row.data.attachmentId),
    409,
    'This reference is already processing or needs an attached video.',
  );
  const briefVersion = (row.data.briefVersion || 0) + 1;
  await commit(
    changed(row, { status: 'received', briefVersion, message: 'Inspecting the source again.' }),
    newJob('analyze', id, null, { briefVersion, refreshSource: true, priorStatus: row.data.status }),
  );
  return { id };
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
    const effectiveNote = note || r.data.note;
    const ref = changed(r, {
      note: effectiveNote,
      turns: [{ at: clock(), id: uid('edit'), note: effectiveNote }],
      attachmentId: file || r.data.attachmentId,
      analysis: file ? null : r.data.analysis,
      status: 'received',
      suggestion: null,
      variants: [],
      briefVersion: (r.data.briefVersion || 0) + 1,
      quietUntil: 0,
      message: 'Waiting for analysis.',
    });
    await commit(ref, ...(await scheduleAnalysis(ref)));
  } catch (e) {
    if (file) await bucket().delete(file);
    throw e;
  }
  return { id };
}
export async function assign(id, input) {
  return assignReviewed(await need(id, 'reference'), input);
}

export async function draftFromReference(id, input) {
  const requestId = String(input.requestId || '');
  requireThat(/^[a-z0-9-]{20,60}$/i.test(requestId), 400, 'Reload the draft form and try again.');
  const ref = await need(id, 'reference');
  const draftId = 'draft_' + (await digest(JSON.stringify(['adapt', id, input.accountId, requestId]))).slice(0, 36);
  if (await get(draftId, 'draft')) return { id: draftId };
  requireThat(ref.data.status === 'assigned' && (ref.data.analysis || ref.data.url || ref.data.attachmentId), 409,
    'Wait for this reference to finish inspection first.');
  const account = await need(text(input.accountId, 100), 'account');
  const treatment = input.treatment || '';
  requireThat(!treatment || (treatment === 'model-training' && isTrainingAccount(account.data)), 400, 'Choose a treatment for this account.');
  const brief = text(input.direction, 1200);
  const subject = treatment === 'model-training' ? trainingTitle : brief;
  requireThat(subject, 400, 'Describe the new draft or choose a treatment.');
  const rows = buildDrafts({ ...ref.data, variants: [subject] }, account.data, {
    id: draftId, studioAdaptation: true, creativeBrief: brief,
    ...(treatment ? { requestedTreatment: treatment } : {}),
  }, brief);
  try {
    await commit(...rows);
  } catch (error) {
    if (error.status !== 409 || !(await get(draftId, 'draft'))) throw error;
  }
  return { id: draftId };
}

async function assignReviewed(reference, input, receipt) {
  requireThat(
    reference.data.status === 'needs_review',
    409,
    'This reference already has a destination or needs more information.',
  );
  const isNew = Boolean(input.newAccount);
  const account = isNew
    ? make('account', { ...profile(input.newAccount), id: uid('acct'), createdAt: clock() })
    : await need(text(input.accountId, 100), 'account');
  const assigned = changed(reference, {
    accountId: account.id,
    status: 'assigned',
    suggestion: null,
    message: 'Assigned to ' + account.data.name + '.',
  });
  const drafts = buildDrafts(assigned.data, account.data);
  const records = [assigned, ...(isNew ? [account] : []), ...drafts];
  if (receipt) await commitTextApproval(reference, [...records, receipt]);
  else await commit(...records);
  return { id: drafts[0].id };
}
export async function newCut(id, input) {
  const prior = await need(id, 'draft');
  const requestId = String(input.requestId || '');
  requireThat(/^[a-z0-9-]{20,60}$/i.test(requestId), 400, 'Reload the editor and try again.');
  const cutId = 'draft_' + (await digest(id + ':' + requestId)).slice(0, 36);
  const existing = await get(cutId, 'draft');
  if (existing) return { id: cutId };
  requireThat(
    prior.version === Number(input.revision) &&
      prior.data.plan &&
      prior.data.mediaId &&
      ['ready', 'published', 'publish_failed'].includes(prior.data.status),
    409,
    'Review the latest finished draft first.',
  );
  if (input.soundtrack) {
    requireThat(prior.data.plan.visualTreatment === 'model-training' && Object.hasOwn(trainingSoundtracks, input.soundtrack),
      400, 'Choose a soundtrack available for this draft.');
    requireThat(!input.treatment && !text(input.direction, 1200), 400, 'Use a creative cut to change the picture.');
    const base = prior.data;
    const plan = { ...base.plan, trainingSoundtrack: input.soundtrack, soundtrackSelected: true };
    delete plan.unavailableSoundtrack;
    const draft = make('draft', {
      id: cutId, accountId: base.accountId, refId: base.refId, parentId: id,
      direction: base.direction || base.title, creativeBrief: base.creativeBrief || '', studioAdaptation: true,
      title: base.title, caption: base.caption, trimStart: base.trimStart || 0, trimEnd: base.trimEnd || 0,
      duration: base.duration, sourceDuration: base.sourceDuration, plan,
      soundtrackBaseMediaId: base.mediaId, mediaId: null, status: 'queued', createdAt: clock(),
      message: 'Waiting for the soundtrack mix.', postUrl: null,
    });
    try {
      await commit(changed(prior, { latestCutId: cutId }), draft, newJob('render', base.refId, cutId, { accountId: base.accountId }));
    } catch (error) {
      if (error.status !== 409 || !(await get(cutId, 'draft'))) throw error;
    }
    return { id: cutId };
  }
  const treatment = input.treatment || '';
  const treatmentDirections = {
    'model-training': 'Show how labeled catches teach an arcade rover to predict a new landing.',
    'gpu-cooling': 'Follow heat from the GPU die through its heat pipe and fins to the air moved by the fan.',
    'machine-cutaway': 'Use a physical machine cutaway for this cut.',
    diagram: 'Use a diagram for this cut.',
  };
  const allowsTreatment = treatment === 'model-training'
    ? prior.data.plan.visualTreatment === 'model-training' || prior.data.plan.diagram === 'gradient-descent'
    : prior.data.plan.diagram === 'gpu-parallel-lanes' && Object.hasOwn(treatmentDirections, treatment);
  requireThat(!treatment || allowsTreatment, 400, 'Choose a treatment available for this draft.');
  const ownerDirection = text(input.direction, 1200);
  const direction = ownerDirection || treatmentDirections[treatment];
  requireThat(direction, 400, 'Describe what you want to change in this cut.');
  const ref = await need(prior.data.refId, 'reference');
  let topic = prior.data.direction || prior.data.title;
  if (treatment === 'model-training') topic = trainingTitle;
  else if (treatment === 'gpu-cooling') topic = 'What keeps a GPU cool?';
  else if (treatment && prior.data.plan.visualTreatment === 'gpu-cooling') {
    topic = treatment === 'machine-cutaway' ? 'How does a GPU draw a frame?' : 'How does a GPU share the work?';
  }
  const rows = buildDrafts(
    { ...ref.data, variants: [topic] },
    { id: prior.data.accountId },
    {
      id: cutId,
      parentId: id,
      revisionDirection: direction,
      ...(prior.data.studioAdaptation ? { studioAdaptation: true, creativeBrief: prior.data.creativeBrief } : {}),
      ...(treatment ? { requestedTreatment: treatment } : {}),
    },
    // Choosing this episode's subject alone is not feedback about the account's style.
    treatment === 'gpu-cooling' || treatment === 'model-training' ? ownerDirection : undefined,
  );
  try {
    await commit(changed(prior, { latestCutId: cutId }), ...rows);
  } catch (err) {
    if (err.status !== 409 || !(await get(cutId, 'draft'))) throw err;
  }
  return { id: cutId };
}

export async function editDraft(id, input) {
  const d = await need(id, 'draft'),
    v = d.data;
  requireThat(
    Number(input.revision) === d.version,
    409,
    'A newer draft exists. Refresh before editing.',
  );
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
    newJob('learn', v.refId, id, {
      accountId: v.accountId,
      learning: {
        eventId: 'edit-' + id + '-' + d.version,
        kind: 'edit',
        at: clock(),
        before: { title: v.title, caption: v.caption, trimStart: v.trimStart || 0, trimEnd: v.trimEnd || 0 },
        after: { title, caption, trimStart: start, trimEnd: end },
      },
    }),
    ...(render ? [newJob('render', v.refId, id, { accountId: v.accountId })] : []),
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
  if (a.data.platform === 'instagram') {
    const issue = instagramPublishIssue(v);
    requireThat(!issue, 409, issue);
  }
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
    newJob('render', d.data.refId, id, { accountId: d.data.accountId }),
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
