import { createCanvas, loadImage } from '@napi-rs/canvas';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { artBrief, digest, roles } from './art-brief.mjs';
import { generateArtSheet, originalImage } from './art-generation.mjs';
import { MediaError } from './process.mjs';

const keyPattern = /^[a-f0-9]{64}$/;
const provider = 'ChatGPT image generation';
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const pending = new Map();

function artDirectory(options) {
  const state =
    options?.stateDir ||
    process.env.REEL_RUNNER_STATE_DIR ||
    join(homedir(), '.local', 'state', 'reel-studio');
  return join(state, 'art');
}

async function optionalFile(file) {
  try {
    return await readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function optionalJSON(file) {
  const bytes = await optionalFile(file);
  return bytes ? JSON.parse(bytes) : null;
}

async function saveOnce(file, bytes) {
  const staging = file + '.' + randomUUID();
  try {
    await writeFile(staging, bytes, { flag: 'wx', mode: 0o600 });
    await link(staging, file);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  } finally {
    await rm(staging, { force: true });
  }
}

function validManifest(value) {
  return (
    value?.version === 1 &&
    keyPattern.test(value.key) &&
    keyPattern.test(value.imageDigest) &&
    keyPattern.test(value.promptDigest)
  );
}

function invalidSheet() {
  return new MediaError(
    'art_image',
    'The illustration sheet must be a square, high-resolution PNG. Retry this draft to generate usable plates.',
  );
}

function checkPng(bytes) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length < 32 ||
    bytes.length > 20 * 1024 * 1024 ||
    !bytes.subarray(0, 8).equals(pngSignature) ||
    bytes.toString('ascii', 12, 16) !== 'IHDR'
  )
    throw invalidSheet();
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width < 800 || height < 800 || width > 3840 || height > 3840 || Math.abs(width / height - 1) > 0.03)
    throw invalidSheet();
}

async function restoreSheet(directory, item) {
  if (!validManifest(item))
    throw new MediaError('art_manifest', 'The draft’s illustration manifest is invalid.');
  const sheet = join(directory, item.imageDigest + '.png');
  let bytes = await optionalFile(sheet);
  if (!bytes) {
    const metadata = await optionalJSON(join(directory, item.key + '.json'));
    bytes = metadata?.origin && (await originalImage(metadata.origin));
    if (bytes && digest(bytes) === item.imageDigest) await saveOnce(sheet, bytes);
  }
  if (!bytes || digest(bytes) !== item.imageDigest) {
    throw new MediaError(
      'art_missing',
      'The original illustrations for this edit are missing. Restore the worker’s art cache to preserve this draft’s artwork.',
    );
  }
  checkPng(bytes);
  return bytes;
}

// One active generator per content key across processes. Each output stays immutable even if
// the runner is interrupted between writing its sheet, manifest and per-draft pointer.
async function claimGeneration(directory, key) {
  const lock = join(directory, key + '.lock');
  const started = Date.now();
  while (Date.now() - started < 550000) {
    if (await optionalJSON(join(directory, key + '.json'))) return null;
    try {
      await mkdir(lock, { mode: 0o700 });
      return lock;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const s = await lstat(lock).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
        return null;
      });
      if (s && Date.now() - s.mtimeMs > 510000) {
        await rm(lock, { recursive: true, force: true });
      } else {
        await sleep(750);
      }
    }
  }
  throw new MediaError('art_busy', 'Illustration generation is still running. Retry this draft shortly.');
}

async function prepare(input, options, directory, key, brief, draftFile) {
  const existing = (await optionalJSON(draftFile)) || input.plan.artDirection || input.seedManifest;
  if (existing) {
    if (!validManifest(existing))
      throw new MediaError('art_manifest', 'The draft’s illustration manifest is invalid.');
    await restoreSheet(directory, existing);
    await saveOnce(draftFile, JSON.stringify(existing));
    const selected = await optionalJSON(draftFile);
    await restoreSheet(directory, selected);
    return selected;
  }
  const metadataFile = join(directory, key + '.json');
  let metadata = await optionalJSON(metadataFile);
  if (!metadata) {
    const lock = await claimGeneration(directory, key);
    try {
      metadata = await optionalJSON(metadataFile);
      if (!metadata && lock) {
        const work = await mkdtemp(join(input.workDir || tmpdir(), 'reel-art-'));
        try {
          const { bytes, origin, anchors, sourcePrompt } = await (options.generate || generateArtSheet)(
            brief.prompt,
            work,
          );
          checkPng(bytes);
          // Validate compressed pixel data before making this the permanently selected art.
          await loadImage(bytes);
          const imageDigest = digest(bytes);
          const manifest = {
            version: 1,
            key,
            provider,
            roles: [...roles],
            style: brief.style,
            promptDigest: brief.promptDigest,
            imageDigest,
          };
          const record = {
            manifest,
            origin: origin || null,
            anchors: anchors || null,
            prompt: sourcePrompt || brief.prompt,
          };
          await saveOnce(join(directory, imageDigest + '.png'), bytes);
          await saveOnce(metadataFile, JSON.stringify(record));
          metadata = await optionalJSON(metadataFile);
        } finally {
          await rm(work, { recursive: true, force: true });
        }
      }
    } finally {
      if (lock) await rm(lock, { recursive: true, force: true });
    }
  }
  if (!validManifest(metadata?.manifest))
    throw new MediaError('art_manifest', 'The worker could not recover this illustration manifest.');
  await restoreSheet(directory, metadata.manifest);
  await saveOnce(draftFile, JSON.stringify(metadata.manifest));
  // Simultaneous first renders of a draft must all use the winning draft pointer.
  const selected = await optionalJSON(draftFile);
  await restoreSheet(directory, selected);
  return selected;
}

export async function prepareDraftArt(input, options = {}) {
  const { plan, draftId } = input;
  if (!plan || typeof draftId !== 'string' || !draftId.trim())
    throw new Error('A draft and its plan are required to prepare artwork.');
  const directory = artDirectory(options);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const brief = artBrief(plan);
  // Identical account + subject + visual brief may share a real generated sheet across revisions.
  const key = digest(JSON.stringify(['reel-art-v1', plan.handle || '', brief.promptDigest]));
  const draftFile = join(directory, 'draft-' + digest(draftId) + '.json');
  if (!pending.has(draftFile)) {
    pending.set(
      draftFile,
      prepare(input, options, directory, key, brief, draftFile).finally(() => pending.delete(draftFile)),
    );
  }
  return pending.get(draftFile);
}

export async function loadArtDirection(plan, _workDir, options = {}) {
  const item = plan?.artDirection;
  if (!item) return null;
  if (!validManifest(item))
    throw new MediaError('art_manifest', 'The draft’s illustration manifest is invalid.');
  const directory = artDirectory(options);
  const bytes = await restoreSheet(directory, item);
  const atlas = await loadImage(bytes);
  const metadata = await optionalJSON(join(directory, item.key + '.json'));
  const width = Math.floor(atlas.width / 2);
  const height = Math.floor(atlas.height / 2);
  const plates = roles.map((role, i) => {
    const image = createCanvas(width, height);
    const context = image.getContext('2d');
    const x = i % 2 ? atlas.width - width : 0;
    const y = i > 1 ? atlas.height - height : 0;
    context.drawImage(atlas, x, y, width, height, 0, 0, width, height);
    return { role, image, width, height, alpha: false, anchors: metadata?.anchors?.[role] || {} };
  });
  return { key: item.key, provider, plates };
}
