import { env } from 'cloudflare:workers';
import { publicInspection, publicFormatMapping, playableCues } from './inspection.mjs';
import { soundtrackFor } from '../../runner/media/training-soundtracks.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function requireThat(ok, status, message) {
  if (!ok) throw new HttpError(status, message);
}
export const clock = () => Date.now();
export const uid = (prefix) => prefix + '_' + crypto.randomUUID();
export const make = (kind, data) => ({ kind, id: data.id, version: 0, data });
export const changed = (row, fields) => ({ ...row, data: { ...row.data, ...fields } });
export const text = (value, max = 1200) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
export const response = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
export function db() {
  requireThat(env.DB, 503, 'Workspace storage is unavailable.');
  return env.DB;
}
export function bucket() {
  requireThat(env.BUCKET, 503, 'Media storage is unavailable.');
  return env.BUCKET;
}
export async function digest(input) {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(raw)].map((c) => c.toString(16).padStart(2, '0')).join('');
}
const unpack = (r) =>
  r ? { id: r.id, kind: r.kind, version: r.version, data: JSON.parse(r.value) } : null;
export async function get(id, kind) {
  const r = unpack(await db().prepare('SELECT * FROM studio_records WHERE id=?').bind(id).first());
  return r && (!kind || r.kind === kind) ? r : null;
}
export async function need(id, kind) {
  const r = await get(id, kind);
  requireThat(r, 404, 'This ' + kind + ' could not be found.');
  return r;
}
export async function list(kind) {
  const { results } = await db()
    .prepare('SELECT * FROM studio_records WHERE kind=? ORDER BY updated DESC, id')
    .bind(kind)
    .all();
  return results.map(unpack);
}
export async function allRows(sql, values) {
  return (
    await db()
      .prepare(sql)
      .bind(...values)
      .all()
  ).results.map(unpack);
}
export function commit(...records) {
  return writeBatch(records);
}

export function commitTextApproval(reference, records) {
  // Recheck ambiguity inside the same transaction as the new draft and its message receipt.
  const guard = db()
    .prepare(
      `UPDATE studio_records SET version=-1 WHERE id=? AND 1!=(
    SELECT count(*) FROM studio_records WHERE kind='reference' AND state='needs_review'
    AND json_extract(value,'$.chatId')=?
  )`,
    )
    .bind(reference.id, reference.data.chatId);
  return writeBatch(records, [guard]);
}

async function writeBatch(records, checks = []) {
  if (!records.length) return;
  // Raising the version CHECK on a stale write rolls back the ENTIRE D1 batch,
  // including queue entries. No partly-created drafts or duplicate approvals.
  const q = `INSERT INTO studio_records (id,kind,state,version,updated,value) VALUES(?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       state=excluded.state,
       updated=excluded.updated,
       value=excluded.value,
       version=CASE WHEN studio_records.version=excluded.version-1 THEN excluded.version ELSE -1 END`;
  const now = clock();
  try {
    const mutations = records.map((row) =>
      db()
        .prepare(q)
        .bind(row.id, row.kind, row.data.status || '', row.version + 1, now, JSON.stringify(row.data)),
    );
    await db().batch([...checks, ...mutations]);
  } catch (e) {
    if (
      String(e).includes('studio_expected_version') ||
      String(e.cause).includes('studio_expected_version')
    )
      throw new HttpError(409, 'This item changed. Refresh and try again.');
    throw e;
  }
}
export function profile(input, base = {}) {
  const p = { ...base };
  for (const key of ['name', 'platform', 'handle', 'about', 'tone'])
    if (key in input) p[key] = text(input[key], key === 'name' || key === 'handle' ? 100 : 1000);
  p.handle = (p.handle || '').replace(/^@/, '').trim();
  p.platform = (p.platform || '').toLowerCase();
  requireThat(
    p.name && p.about && ['instagram', 'tiktok', 'youtube'].includes(p.platform),
    400,
    'Enter an account name, description, and supported platform.',
  );
  requireThat(!p.handle || /^[\w.-]{1,64}$/.test(p.handle), 400, 'Use an account handle without a URL.');
  if (
    p.platform !== 'instagram' ||
    base.platform !== p.platform ||
    String(base.handle || '').toLowerCase() !== p.handle.toLowerCase()
  )
    delete p.externalId;
  if (input.externalId && p.platform === 'instagram') {
    requireThat(
      typeof input.externalId === 'string' && /^\d{1,32}$/.test(input.externalId) && p.handle,
      400,
      'Use the connected Instagram account ID and handle.',
    );
    p.externalId = input.externalId;
  }
  if ('visualMode' in input) {
    requireThat(
      ['reference', 'pixel-score', 'illustrated'].includes(input.visualMode),
      400,
      'Choose an available visual style.',
    );
    p.visualMode = input.visualMode;
  }
  p.tone = p.tone || '';
  return p;
}
export function cleanURL(raw) {
  if (!raw) return '';
  let u;
  try {
    u = new URL(raw);
  } catch {}
  requireThat(
    u && u.protocol === 'https:' && !u.username && !u.password,
    400,
    'Enter a valid HTTPS video link.',
  );
  return u.href;
}
export function newJob(type, refId, draftId = null, extra = {}) {
  return make('job', {
    id: uid('job'),
    type,
    refId,
    draftId,
    status: 'queued',
    createdAt: clock(),
    attempts: 0,
    ...extra,
  });
}
export function sendNotice(ref, draft, message, guard = {}) {
  return ref.source === 'imessage' && ref.chatId
    ? [newJob('notify', ref.id, draft?.id || null, { notice: message, ...guard })]
    : [];
}
export function publicRef(r) {
  const { chatId, eventId, turns, analysis, ...rest } = r.data;
  return { ...rest, inspection: publicInspection(analysis) };
}
export function instagramPublishIssue(draft) {
  function seconds(value) {
    if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return NaN;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : NaN;
  }
  let duration = seconds(draft.duration);
  if (!(duration > 0)) {
    // Older renders may only store their full length and the trims used for this cut.
    const storedSource = seconds(draft.sourceDuration);
    const source = storedSource > 0 ? storedSource : seconds(draft.plan?.duration);
    const trimmed = seconds(draft.trimStart ?? 0) + seconds(draft.trimEnd ?? 0);
    duration = source > 0 ? source - trimmed : NaN;
  }
  if (!Number.isFinite(duration))
    return 'This cut’s duration is unavailable. Create a new cut to post it on Instagram.';
  return duration < 3 ? 'Instagram Reels need at least 3 seconds. Make a longer cut to post.' : '';
}
export function publicDraft(r) {
  const { plan, uncertain, ...rest } = r.data;
  delete rest.soundtrackBaseMediaId;
  const canEdit = !!plan && !uncertain && ['ready', 'publish_failed'].includes(rest.status);
  const canRetryPublish = !!rest.mediaId && !uncertain && rest.status === 'publish_failed';
  return {
    ...rest,
    canEdit,
    canRetryPublish,
    instagramPublishIssue: instagramPublishIssue(r.data),
    supportsGpuTreatment: plan?.diagram === 'gpu-parallel-lanes',
    supportsTrainingTreatment: plan?.visualTreatment === 'model-training' || plan?.diagram === 'gradient-descent',
    ...(plan?.visualTreatment === 'model-training' ? { trainingSoundtrack: plan.trainingSoundtrack || 'original' } : {}),
    ...(plan?.unavailableSoundtrack ? { soundtrackFallback: true } : {}),
    ...(plan?.soundtrackSelected && soundtrackFor(plan) ? { soundtrackLabel: soundtrackFor(plan).label } : {}),
    ...(['gpu-cooling', 'model-training'].includes(plan?.visualTreatment) && plan.summary ? { summary: text(plan.summary, 420) } : {}),
    formatMapping: publicFormatMapping(plan),
    soundMarks: playableCues(plan, rest.trimStart, rest.trimEnd),
    preferencesUsed: (Array.isArray(plan?.accountPreferences) ? plan.accountPreferences : [])
      .filter((entry) => typeof entry?.preference === 'string')
      .slice(0, 35)
      .map(({ dimension, preference }) => ({ dimension: text(dimension, 32), preference: text(preference, 180) })),
    revision: r.version,
  };
}
export async function auth(request) {
  const bearer = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (bearer) {
    const paired = await get('worker-key', 'setting');
    const expected =
      paired?.data.hash || (env.REEL_RUNNER_SECRET && (await digest(env.REEL_RUNNER_SECRET)));
    if (expected && expected === (await digest(bearer))) return 'runner';
    throw new HttpError(401, 'The runner token is invalid.');
  }
  const requestURL = new URL(request.url);
  const local =
    env.REEL_LOCAL_DEV === '1' && ['127.0.0.1', 'localhost', '[::1]'].includes(requestURL.hostname);
  const id = request.headers.get('oai-authenticated-user-id');
  requireThat(id || local, 401, 'Sign in to the private workspace to continue.');
  if (!['GET', 'HEAD'].includes(request.method)) {
    const origin = request.headers.get('origin');
    requireThat(!origin || origin === requestURL.origin, 403, 'Cross-origin writes are disabled.');
  }
  if (id) {
    const holder = await get('owner', 'setting');
    if (!holder) await commit(make('setting', { id: 'owner', user: id }));
    else requireThat(holder.data.user === id, 403, 'This workspace belongs to another account.');
  }
  return 'user';
}
export async function fields(request) {
  if ((request.headers.get('content-type') || '').startsWith('multipart/form-data')) {
    const size = Number(request.headers.get('content-length') || 0);
    requireThat(size <= 26 * 1024 * 1024, 413, 'Attach a video smaller than 25 MB.');
    try {
      return Object.fromEntries(await request.formData());
    } catch {
      throw new HttpError(400, 'Invalid multipart attachment. Resend the video or use a link.');
    }
  }
  try {
    const value = await request.json();
    requireThat(
      value && typeof value === 'object' && !Array.isArray(value),
      400,
      'Expected a JSON object.',
    );
    return value;
  } catch {
    throw new HttpError(400, 'Expected a JSON object.');
  }
}
export async function storeAttachment(file) {
  if (!file || file === '') return null;
  requireThat(
    typeof file === 'object' &&
      typeof file.stream === 'function' &&
      Number.isFinite(file.size) &&
      file.size > 0,
    400,
    'Attach a nonempty video file.',
  );
  requireThat(file.size <= 25 * 1024 * 1024, 413, 'Attach a video smaller than 25 MB.');
  const header = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  const ascii = new TextDecoder('latin1').decode(header);
  const atom = ascii.slice(4, 8);
  let ext;
  if (
    header[0] === 0x1a &&
    header[1] === 0x45 &&
    header[2] === 0xdf &&
    header[3] === 0xa3 &&
    ascii.includes('webm')
  )
    ext = 'webm';
  if (atom === 'ftyp') {
    const length = new DataView(header.buffer).getUint32(0);
    if (length >= 16 && length <= file.size) {
      const brands = [ascii.slice(8, 12)];
      for (let i = 16; i + 4 <= Math.min(length, header.length); i += 4)
        brands.push(ascii.slice(i, i + 4));
      if (brands.includes('qt  ')) ext = 'mov';
      else if (
        brands.some((b) => /^(?:iso[0-9a-z]{1}|mp4[12v]|avc1|dash|MSNV|M4V[ HP]|F4V |cmf[cs])$/i.test(b))
      )
        ext = 'mp4';
    }
  } else if (['mdat', 'moov', 'wide', 'free', 'skip'].includes(atom)) {
    // Older QuickTime files can start with a movie/data atom instead of ftyp.
    const length = new DataView(header.buffer).getUint32(0);
    if (header.length >= 8 && (length === 0 || (length >= 8 && length <= file.size))) ext = 'mov';
  }
  requireThat(ext, 415, 'Attach an MP4, MOV, or WebM video.');
  const type = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }[ext];
  const id = uid('input') + '.' + ext;
  await bucket().put(id, file.stream(), { httpMetadata: { contentType: type } });
  return id;
}
