import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ffmpeg, command } from './process.mjs';

const maxSize = 3 * 1024 * 1024;

function cacheFile(ref, stateDir) {
  if (!ref?.id || (!ref.url && !ref.attachmentId)) return null;
  const key = createHash('sha256')
    .update(JSON.stringify([ref.id, ref.url, ref.attachmentId]))
    .digest('hex');
  const directory = join(
    stateDir || process.env.REEL_RUNNER_STATE_DIR || join(homedir(), '.local', 'state', 'reel-studio'),
    'source-boards'
  );
  return { directory, file: join(directory, key + '.json') };
}

export async function rememberSourceBoards(ref, frames, stateDir) {
  const cache = cacheFile(ref, stateDir);
  if (!cache || !frames?.length) return;
  const boards = [];
  for (const path of frames.slice(0, 3)) {
    const info = await stat(path);
    if (!info.isFile() || !info.size || info.size > maxSize) return;
    boards.push((await readFile(path)).toString('base64'));
  }
  await mkdir(cache.directory, { mode: 0o700, recursive: true });
  const temporary = cache.file + '.' + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify(boards), { mode: 0o600 });
    await rename(temporary, cache.file);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function readSourceBoards(ref, workDir, stateDir) {
  const cache = cacheFile(ref, stateDir);
  if (!cache) return [];
  try {
    const saved = JSON.parse(await readFile(cache.file, 'utf8'));
    if (!Array.isArray(saved) || !saved.length || saved.length > 3) return [];
    const files = [];
    for (const [i, encoded] of saved.entries()) {
      if (typeof encoded !== 'string' || encoded.length > Math.ceil(maxSize / 3) * 4) return [];
      const bytes = Buffer.from(encoded, 'base64');
      if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return [];
      const file = join(workDir, 'source-board-' + i + '.jpg');
      await writeFile(file, bytes, { mode: 0o600 });
      files.push(file);
    }
    return files;
  } catch {
    return [];
  }
}

export async function previousCutBoard(buffer, duration, workDir) {
  if (!Number.isFinite(duration) || duration < 0.5 || duration > 120 || buffer.length > 32 * 1024 * 1024)
    return null;
  const movie = join(workDir, 'reviewed-cut.mp4');
  const board = join(workDir, 'reviewed-cut-board.jpg');
  await writeFile(movie, buffer, { mode: 0o600 });
  try {
    const filter =
      'fps=' +
      (9 / duration).toFixed(8) +
      ':start_time=0,scale=216:384:force_original_aspect_ratio=decrease,pad=216:384:(ow-iw)/2:(oh-ih)/2,tile=3x3:padding=3:color=black';
    await command(
      ffmpeg,
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-format_whitelist',
        'mov',
        '-i',
        movie,
        '-an',
        '-vf',
        filter,
        '-frames:v',
        '1',
        '-q:v',
        '4',
        '-y',
        board,
      ],
      { timeout: 20000 }
    );
    return (await stat(board)).size > 0 ? board : null;
  } finally {
    await rm(movie, { force: true });
  }
}
