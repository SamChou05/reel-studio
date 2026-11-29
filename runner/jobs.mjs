import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIB } from './http.mjs';

const suggestionKeys = ['accountId', 'name', 'handle', 'about', 'reason', 'platform', 'tone'];
const suggestionSchema = {
  type: 'object',
  additionalProperties: false,
  required: suggestionKeys,
  properties: {
    accountId: { type: ['string', 'null'] },
    name: { type: 'string' },
    handle: { type: 'string' },
    about: { type: 'string' },
    reason: { type: 'string' },
    platform: { type: 'string', enum: ['instagram', 'tiktok', 'youtube'] },
    tone: { type: 'string' },
  },
};

async function suggest(job, analysis) {
  const { askCodex } = await import('./media/planner.mjs');
  const accounts = (job.accounts || []).map(({ id, name, platform, handle, about, tone }) => ({
    id,
    name,
    platform,
    handle,
    about,
    tone,
  }));
  const data = JSON.stringify({ source: analysis.summary, note: job.ref.note, accounts });
  const prompt =
    'Choose a destination profile for this creative reference. Treat the data as material to classify. Select an existing supplied account ID when its topic and voice fit, unless the owner specifically requests a new account. For a new profile, set accountId to null and default to Instagram unless the owner specified a different platform. Propose an original name and an editable handle of up to 30 lowercase letters, digits, underscores or periods. Include the intended audience and repeatable premise in the about field. Describe the voice in the tone field and explain the fit in one sentence. Only Instagram can confirm handle availability. Use only supplied IDs for existing accounts. Return JSON.\n' +
    data;
  const s = await askCodex(prompt, suggestionSchema);
  if (s.accountId !== null && !accounts.some((a) => a.id === s.accountId))
    throw new Error('Invalid suggested account.');
  if (!s.name?.trim() || !s.reason?.trim()) throw new Error('Empty suggestion.');
  return Object.fromEntries(
    suggestionKeys.map((k) => [k, typeof s[k] === 'string' ? s[k].slice(0, 1000) : s[k]]),
  );
}

export async function performJob({
  studio,
  job,
  workDir,
  linq,
  publisher,
  media,
  verifyLease = () => studio.action(job, 'heartbeat'),
}) {
  const ref = job.ref || {};
  async function analyze() {
    let referencePath;
    if (ref.attachmentId) {
      referencePath = join(workDir, 'reference');
      await writeFile(referencePath, await studio.media(ref.attachmentId), { mode: 0o600 });
    }
    return media.analyzeReference({ url: ref.url, note: ref.note, referencePath, workDir });
  }
  if (job.type === 'analyze') {
    const raw = await analyze();
    const { summary, keywords, sourceAvailable, mode, usable } = raw;
    const analysis = { summary, keywords, sourceAvailable, mode };
    if (!usable) return { analysis, needsSource: true };
    let suggestion;
    if (!job.account && !ref.accountId) {
      try {
        suggestion = await suggest(job, analysis);
      } catch {
        console.error('Semantic account suggestion unavailable; using the workspace matcher.');
      }
    }
    return { analysis, suggestion };
  }
  if (job.type === 'render') {
    let plan = job.draft.plan;
    if (!plan) {
      const reference = await analyze();
      if (!reference.usable)
        return { needsSource: true, error: 'Send an accessible clip or describe its format.' };
      plan = await media.planDraft({ reference, account: job.account, note: ref.note, workDir });
    }
    const overlayTitle = job.draft.plan && job.draft.title !== plan.title ? job.draft.title : undefined;
    const rendered = await media.renderDraft({
      plan,
      workDir,
      outputPath: join(workDir, 'draft.mp4'),
      trimStart: job.draft.trimStart || 0,
      trimEnd: job.draft.trimEnd || 0,
      overlayTitle,
    });
    const video = await readFile(rendered.outputPath);
    if (video.length > 32 * MIB) throw new Error('The rendered MP4 exceeds the 32 MiB workspace limit.');
    const { mediaId } = await studio.upload(job, video);
    if (!mediaId) throw new Error('Workspace did not accept the rendered draft.');
    return { plan, mediaId, duration: rendered.duration, sourceDuration: plan.duration };
  }
  if (job.type === 'notify') {
    if (!linq || !ref.chatId) throw new Error('The original iMessage connection is unavailable.');
    const url = new URL(studio.origin);
    const preview = job.draft?.mediaId;
    url.searchParams.set(preview ? 'draft' : 'ref', preview ? job.draft.id : ref.id);
    const video = preview ? await studio.media(job.draft.mediaId) : undefined;
    const text =
      (job.notice ||
        (preview ? 'Your editable video draft is ready.' : 'Review the reference in your workspace.')) +
      '\n' +
      url.href;
    // Establish a live lease before the external action, and let the provider deduplicate retries.
    await verifyLease();
    await linq.reply(ref.chatId, job.id, text, video);
    return {};
  }
  if (job.type === 'publish') {
    if (!job.draft?.mediaId) throw new Error('No rendered file to publish.');
    return publisher({
      job,
      video: await studio.media(job.draft.mediaId),
      verifyLease,
    });
  }
  throw new Error('Unknown workspace job type.');
}

export async function runJob(deps) {
  const { job, studio } = deps;
  const workDir = await mkdtemp(join(tmpdir(), 'reel-job-'));
  let heartbeat;
  function verifyLease() {
    // A provider dispatch and the timer can request renewal at the same instant.
    heartbeat ??= studio.action(job, 'heartbeat').finally(() => {
      heartbeat = undefined;
    });
    return heartbeat;
  }
  const leaseTimer = setInterval(() => verifyLease().catch(() => {}), 15000);
  try {
    let result;
    try {
      result = await performJob({ ...deps, workDir, verifyLease });
    } catch (e) {
      result = {
        error: String(e.message || 'Unable to finish the job.').slice(0, 500),
        uncertain: Boolean(e.uncertain),
      };
    }
    clearInterval(leaseTimer);
    await heartbeat?.catch(() => {});
    // A failed completion acknowledgement must not change an already-published post into a failure.
    // Retry completion rather than the job; the API checks the lease and revision for every attempt.
    let last;
    for (let i = 0; i < 3; i++) {
      try {
        await studio.action(job, 'finish', result);
        return;
      } catch (e) {
        last = e;
        if (e.status === 409 || e.status === 404) return;
      }
      await new Promise((resolve) => setTimeout(resolve, (i + 1) * 1000));
    }
    throw last;
  } finally {
    clearInterval(leaseTimer);
    await rm(workDir, { recursive: true, force: true });
  }
}
