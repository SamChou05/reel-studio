import { previousCut } from './previous-cut.mjs';
import {
  allRows,
  db,
  clock,
  get,
  need,
  list,
  commit,
  changed,
  make,
  text,
  bucket,
  requireThat,
  uid,
  newJob,
  sendNotice,
} from './store.mjs';
import { buildDrafts } from './library.mjs';
import { recommend, recommendationAccounts, suggestionInstruction } from './match.mjs';
import { requestedVariants } from './brief.mjs';
import { accountMemory, memoryEventRows, planningMemory } from './account-memory.mjs';
import { sanitizeAnalysis } from './inspection.mjs';
const leaseLength = 90000;
function runnerURL(raw) {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (
      u.protocol !== 'https:' &&
      !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))
    )
      return '';
    if (u.username || u.password || u.pathname !== '/connect/instagram' || u.search || u.hash) return '';
    return u.href;
  } catch {
    return '';
  }
}
async function markWorker(input, pairHash) {
  const old = await get('worker-connection', 'setting');
  const publishingAccounts = (Array.isArray(input.publishingAccounts) ? input.publishingAccounts : [])
    .slice(0, 500)
    .filter((a) => a && typeof a === 'object')
    .map((a) => ({
      platform: text(a.platform, 20),
      handle: text(a.handle, 100),
      externalId: text(a.externalId, 100),
    }));
  const messaging = input.messaging === true;
  const messagingLine =
    messaging && typeof input.messagingLine === 'string' && /^\+[1-9]\d{6,14}$/.test(input.messagingLine)
      ? input.messagingLine
      : null;
  const renderHost = ['mac', 'server'].includes(input.renderHost) ? input.renderHost : null;
  const report = {
    messaging,
    messagingLine,
    renderHost,
    publishingAccounts,
    instagramConnectUrl: runnerURL(input.instagramConnectUrl),
    pairHash,
  };
  if (
    old &&
    old.data.seen > clock() - 20000 &&
    Object.keys(report).every((k) => JSON.stringify(report[k]) === JSON.stringify(old.data[k]))
  )
    return report;
  const fields = { id: 'worker-connection', ...report, seen: clock() };
  await commit(old ? changed(old, fields) : make('setting', fields));
  return report;
}
export async function claim(input, pairHash) {
  const worker = await markWorker(input, pairHash);
  const targetKeys = worker.publishingAccounts
    .filter((account) => account.platform === 'instagram' && /^\d{1,32}$/.test(account.externalId))
    .map((account) => account.externalId + ':' + account.handle.replace(/^@/, '').toLowerCase());
  // Filter destinations before limiting the queue. Expired publish leases and
  // pre-upgrade jobs without a destination still pass through for reconciliation.
  const pendingJobs = `SELECT *
    FROM studio_records AS candidate
    WHERE kind='job' AND (state='queued' OR (state='running' AND updated < ?))
      AND coalesce(json_extract(value,'$.notBefore'),0)<=?
      AND (json_extract(value,'$.type')!='notify' OR ?=1)
      AND (json_extract(value,'$.type')!='learn' OR ?=1)
      AND (?=0 OR json_extract(value,'$.type')!='render' OR NOT EXISTS (
        SELECT 1 FROM studio_records AS prior
        WHERE prior.kind='job' AND prior.state IN ('queued','running')
          AND json_extract(prior.value,'$.type')='learn'
          AND (json_extract(prior.value,'$.refId')=json_extract(candidate.value,'$.refId')
            OR (json_extract(prior.value,'$.accountId')=json_extract(candidate.value,'$.accountId')
              AND json_extract(prior.value,'$.createdAt')<=json_extract(candidate.value,'$.createdAt')))
          AND coalesce(json_extract(prior.value,'$.notBefore'),0)<=?
      ))
      AND (
        json_extract(value,'$.type')!='publish'
        OR state='running'
        OR json_extract(value,'$.publishTarget') IS NULL
        OR (json_extract(value,'$.publishTarget.platform')='instagram'
          AND (json_extract(value,'$.publishTarget.externalId') || ':' || lower(ltrim(json_extract(value,'$.publishTarget.handle'),'@'))) IN
            (SELECT value FROM json_each(?) GROUP BY value HAVING COUNT(*)=1)
        )
      )
    ORDER BY CASE WHEN json_extract(value,'$.type')='notify' THEN 0 ELSE 1 END, updated, CASE WHEN json_extract(value,'$.type')='learn' THEN 0 ELSE 1 END, id LIMIT 5`;
  const records = await allRows(pendingJobs, [
    clock() - leaseLength,
    clock(),
    Number(worker.messaging),
    Number(input.accountLearning === true),
    Number(input.accountLearning === true),
    clock(),
    JSON.stringify(targetKeys),
  ]);
  for (const row of records) {
    const job = row.data;
    if (job.status === 'running' && job.until > clock()) continue;
    const ref = await need(job.refId, 'reference');
    const draft = job.draftId ? await need(job.draftId, 'draft') : null;
    if (job.type === 'analyze' && job.briefVersion && job.briefVersion !== ref.data.briefVersion) {
      await commit(changed(row, { status: 'superseded', lease: null }));
      continue;
    }
    if (
      job.type === 'notify' &&
      ((job.refStatus && ref.data.status !== job.refStatus) ||
        (job.expectedMedia && draft?.data.mediaId !== job.expectedMedia))
    ) {
      await commit(changed(row, { status: 'done', lease: null }));
      continue;
    }
    if (job.status === 'running' && job.type === 'publish') {
      await commit(
        changed(row, { status: 'failed', lease: null }),
        changed(draft, {
          status: 'publish_failed',
          uncertain: true,
          message:
            'Publishing was interrupted. Check your Instagram profile before sharing this video again.',
        }),
      );
      continue;
    }
    if (job.type === 'publish') {
      if (!job.publishTarget) {
        await commit(
          changed(row, { status: 'failed', lease: null }),
          changed(draft, {
            status: 'publish_failed',
            uncertain: false,
            message: 'Review your connected Instagram account and approve this draft again.',
          }),
        );
        continue;
      }
    }
    if (job.attempts >= 4) {
      const updates = [changed(row, { status: 'failed', lease: null })];
      if (job.type === 'render' && draft)
        updates.push(
          changed(draft, { status: 'failed', message: 'Interrupted render. You can retry it.' }),
        );
      if (job.type === 'analyze')
        updates.push(
          changed(ref, {
            status: 'needs_source',
            message: 'Reference processing was interrupted. Add a brief or clip to retry.',
          }),
        );
      await commit(...updates);
      continue;
    }
    const lease = uid('lease'),
      until = clock() + leaseLength;
    const updates = [changed(row, { status: 'running', lease, until, attempts: job.attempts + 1 })];
    if (job.type === 'render' && draft?.data.status !== 'rendering')
      updates.push(changed(draft, { status: 'rendering', message: 'Creating your video draft.' }));
    await commit(...updates);
    const accountId = draft?.data.accountId || ref.data.accountId;
    const account = accountId ? await get(accountId, 'account') : null;
    const parent = job.type === 'render' && draft?.data.parentId && !draft.data.plan
      ? await get(draft.data.parentId, 'draft')
      : null;
    const priorStoryboard = parent ? previousCut(draft.data, parent.data, ref.id) : null;
    const accounts =
      job.type === 'analyze' && !account
        ? recommendationAccounts((await list('account')).map((x) => x.data))
        : [];
    return {
      job: {
        id: row.id,
        type: job.type,
        lease,
        ref: ref.data,
        account:
          job.type === 'publish' ? { ...account?.data, ...job.publishTarget } : account?.data || null,
        draft: draft ? { ...draft.data, revision: draft.version } : null,
        analysis: job.refreshSource ? null : ref.data.analysis || null,
        ...(priorStoryboard ? { previousCut: priorStoryboard, previousMediaId: parent.data.mediaId } : {}),
        accounts,
        notice: job.notice || '',
        ...(job.type === 'render' && account ? { memory: await planningMemory(account.id) } : {}),
        ...(job.type === 'learn' && account ? {
          learning: job.learning,
          memory: (await accountMemory(account.id)).entries.map(({slot, preference, valueKey}) => ({
            slot, preference, valueKey,
          })),
        } : {}),
      },
    };
  }
  return { job: null };
}
async function leased(id, lease) {
  const row = await need(id, 'job');
  requireThat(
    lease && row.data.lease === lease && row.data.status === 'running' && row.data.until > clock(),
    409,
    'This job lease has expired.',
  );
  return row;
}
export async function heartbeat(id, lease) {
  const job = await leased(id, lease);
  const now = clock();
  await commit(changed(job, { until: now + leaseLength }));
  // Update only the timestamp. Another /claim may have supplied newer capabilities.
  await db()
    .prepare(
      `UPDATE studio_records
       SET value=json_set(value,'$.seen',?),updated=?,version=version+1
       WHERE id='worker-connection'
         AND CAST(json_extract(value,'$.seen') AS INTEGER)>0
         AND CAST(json_extract(value,'$.seen') AS INTEGER)<?`,
    )
    .bind(now, now, now - 20000)
    .run();
  return { ok: true };
}
export async function upload(id, request) {
  const j = await leased(id, request.headers.get('x-job-lease'));
  requireThat(j.data.type === 'render', 403, 'Only a render can upload a draft.');
  const size = Number(request.headers.get('content-length'));
  requireThat(
    size > 0 &&
      size <= 32 * 1024 * 1024 &&
      request.headers.get('content-type')?.split(';')[0] === 'video/mp4',
    400,
    'Upload an MP4 up to 32 MB with its file length.',
  );
  // Per-lease IDs prevent a late, superseded render from replacing the current asset.
  const mediaId = j.id + '_' + j.data.lease + '.mp4';
  await bucket().put(mediaId, request.body, { httpMetadata: { contentType: 'video/mp4' } });
  return { mediaId };
}
export async function finish(id, body) {
  const j = await leased(id, body.lease),
    job = j.data,
    ref = await need(job.refId, 'reference');
  const draft = job.draftId ? await need(job.draftId, 'draft') : null;
  const problem = text(body.error, 650);
  const updates = [changed(j, { status: problem ? 'failed' : 'done', lease: null, until: 0 })];
  if (job.type === 'learn') {
    if (problem) {
      await commit(
        changed(j, {
          status: job.attempts < 3 ? 'queued' : 'failed',
          lease: null,
          until: 0,
          notBefore: clock() + 30000,
          lastError: problem,
        }),
      );
      return { ok: true };
    }
    requireThat(
      draft && draft.data.refId === ref.id && draft.data.accountId === (draft.data.studioAdaptation ? job.accountId : ref.data.accountId),
      409,
      'The learning source changed.',
    );
    for (let attempt = 0; attempt < 3; attempt++) {
      const rows = await memoryEventRows(draft.data.accountId, {
        ...job.learning,
        draftId: draft.id,
        suggestions: body.suggestions || [],
      });
      try {
        await commit(...rows, ...updates);
        return { ok: true };
      } catch (err) {
        if (err.status !== 409) throw err;
        await leased(id, body.lease);
      }
    }
    requireThat(false, 503, 'Account preferences are being updated. Retry this completion.');
  }
  if (job.type === 'analyze') {
    if (job.briefVersion && job.briefVersion !== ref.data.briefVersion) {
      await commit(changed(j, { status: 'superseded', lease: null }));
      return { ok: true };
    }
    const variants = requestedVariants(ref.data.note, body.variants || body.analysis?.variants);
    const analysis = sanitizeAnalysis(body.analysis);
    // A temporary player failure should leave a previously verified inspection available.
    if (
      job.refreshSource &&
      ref.data.analysis?.formatBlueprint &&
      (body.needsSource || problem || !analysis.formatBlueprint)
    ) {
      updates.push(
        changed(ref, {
          status: job.priorStatus,
          message: 'Could not complete a new inspection. Your previous analysis is available.',
        }),
      );
    } else if (body.needsSource || problem) {
      const message =
        problem ||
        'I could not inspect this reference. Reply with a screen recording or describe the hook, pacing, and ending.';
      updates.push(
        changed(ref, { status: 'needs_source', message, analysis, variants }),
        ...(job.refreshSource ? [] : sendNotice(ref.data, null, message, { refStatus: 'needs_source' })),
      );
    } else if (ref.data.accountId) {
      const account = await need(ref.data.accountId, 'account');
      updates.push(
        changed(ref, {
          status: 'assigned',
          message: 'Assigned to ' + account.data.name + '.',
          analysis,
          variants,
        }),
        ...buildDrafts({ ...ref.data, variants }, account.data),
      );
    } else {
      const accounts = recommendationAccounts((await list('account')).map((a) => a.data));
      const suggestion = recommend(ref.data, analysis, accounts, body.suggestion);
      updates.push(
        changed(ref, {
          status: 'needs_review',
          message: suggestion.reason,
          suggestion,
          analysis,
          variants,
        }),
        ...(job.refreshSource
          ? []
          : sendNotice(
              ref.data,
              null,
              'Suggested ' +
                (suggestion.accountId ? 'account' : 'new profile') +
                ': ' +
                suggestion.name +
                '. ' +
                suggestion.reason +
                ' ' +
                suggestionInstruction(suggestion),
              { refStatus: 'needs_review' },
            )),
      );
    }
  } else if (job.type === 'render') {
    if (problem || body.needsSource) {
      const message = problem || 'The source needs a clip or creative brief.';
      updates.push(
        changed(draft, { status: 'failed', message }),
        ...(draft.data.studioAdaptation ? [] : sendNotice(ref.data, null, message)),
      );
      if (body.needsSource && !draft.data.studioAdaptation) updates.push(changed(ref, { status: 'needs_source', message }));
    } else {
      const mediaId = job.id + '_' + job.lease + '.mp4';
      requireThat(
        body.mediaId === mediaId && (await bucket().head(mediaId)),
        400,
        'The render did not upload a video.',
      );
      const plan = body.plan ?? draft.data.plan,
        duration = Number(body.duration),
        sourceDuration = Number(body.sourceDuration);
      requireThat(
        plan?.scenes?.length &&
          duration > 0 &&
          sourceDuration >= duration - 0.15 &&
          Number.isFinite(duration + sourceDuration),
        400,
        'Invalid rendered video metadata.',
      );
      const first = !draft.data.plan;
      const title = first ? text(plan.title, 120) : draft.data.title;
      updates.push(
        changed(draft, {
          status: 'ready',
          plan,
          title,
          caption: first ? text(plan.caption, 2200) : draft.data.caption,
          mediaId,
          soundtrackBaseMediaId: null,
          duration,
          sourceDuration,
          message: '',
          uncertain: false,
        }),
        ...(draft.data.studioAdaptation ? [] : sendNotice(ref.data, draft.data, (draft.data.parentId ? 'New cut ready — ' : 'Draft ready — ') + title, {
          expectedMedia: mediaId,
        })),
      );
    }
  } else if (job.type === 'publish') {
    if (problem)
      updates.push(
        changed(draft, { status: 'publish_failed', message: problem, uncertain: !!body.uncertain }),
      );
    else {
      requireThat(text(body.postId, 220), 400, 'The platform did not return a published post ID.');
      const u = text(body.postUrl, 1600);
      updates.push(
        changed(draft, {
          status: 'published',
          message: 'Published to Instagram.',
          postId: text(body.postId, 220),
          postUrl: /^https:\/\/(www\.)?instagram\.com\//.test(u) ? u : null,
          uncertain: false,
        }),
      );
    }
  } else if (job.type === 'notify' && problem) {
    // Keep the draft ready; replay only through the provider's stable idempotency key.
    updates[0] = changed(j, {
      status: job.attempts < 3 ? 'queued' : 'failed',
      lease: null,
      until: 0,
      lastError: problem,
    });
  }
  await commit(...updates);
  return { ok: true };
}
