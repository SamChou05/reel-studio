import { readdir, readFile, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { command, MediaError } from './process.mjs';
import { observedLandmarks, registrationInstructions } from './art-landmarks.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const imageFilename = /^[\w-]+\.png$/i;

function subscriptionEnvironment() {
  const names = [
    'HOME',
    'PATH',
    'USER',
    'LOGNAME',
    'TMPDIR',
    'TMP',
    'TEMP',
    'LANG',
    'LC_ALL',
    'CODEX_HOME',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
    'https_proxy',
    'http_proxy',
    'no_proxy',
    'SSL_CERT_FILE',
    'NODE_EXTRA_CA_CERTS',
    'SYSTEMROOT',
  ];
  return Object.fromEntries(names.filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
}

function imageDirectory() {
  return join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'generated_images');
}

export async function originalImage(origin, base = imageDirectory()) {
  if (!uuid.test(origin?.thread) || !imageFilename.test(origin?.filename)) return null;
  const folder = join(base, origin.thread);
  const file = join(folder, origin.filename);
  try {
    if (!(await lstat(folder)).isDirectory()) return null;
    const info = await lstat(file);
    if (!info.isFile() || info.size < 24 || info.size > 20 * 1024 * 1024) return null;
    return await readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function generateArtSheet(
  prompt,
  workDir,
  { run = command, outputDirectory = imageDirectory() } = {},
) {
  const binary = process.env.CODEX_BIN || 'codex';
  const env = subscriptionEnvironment();
  const auth = await run(binary, ['login', 'status'], {
    cwd: workDir,
    env,
    allowFailure: true,
    timeout: 8000,
  });
  if (auth.code || !/logged in using chatgpt/i.test(auth.stdout + auth.stderr)) {
    throw new MediaError(
      'art_auth',
      'Sign in to Codex using ChatGPT on this runner to generate illustrations.',
    );
  }
  const args = [
    'exec',
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    '--ignore-user-config',
    '--ignore-rules',
    '--sandbox',
    'read-only',
    '--disable',
    'apps',
    '--disable',
    'shell_tool',
    '--disable',
    'multi_agent',
    '--disable',
    'shell_snapshot',
    '--enable',
    'image_generation',
    '-c',
    'web_search="disabled"',
    '-c',
    'approval_policy="never"',
    '-',
  ];
  const sourcePrompt =
    prompt.replace('Return only the generated image path, then stop.', '') + '\n' + registrationInstructions;
  const result = await run(binary, args, {
    cwd: workDir,
    env,
    input: sourcePrompt,
    timeout: 480000,
    allowFailure: true,
  });
  let thread, landmarks;
  for (const line of result.stdout.split('\n')) {
    try {
      const event = JSON.parse(line);
      if (event.type === 'thread.started' && uuid.test(event.thread_id)) thread = event.thread_id;
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') {
        const observed = observedLandmarks(event.item.text);
        if (observed) landmarks = observed;
      }
    } catch {
      /* A CLI diagnostic is not a generation event. */
    }
  }
  // Read exclusively from this invocation's tool-owned output directory. A model's reply
  // can contain an arbitrary path, and parallel drafts can finish in any order.
  const files = thread
    ? await readdir(join(outputDirectory, thread)).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      })
    : [];
  const outputs = files.filter((file) => imageFilename.test(file));
  if (outputs.length === 1) {
    const origin = { thread, filename: outputs[0] };
    const bytes = await originalImage(origin, outputDirectory);
    if (bytes) return { bytes, origin, anchors: landmarks || null, sourcePrompt };
  }
  const detail = result.stderr + result.stdout;
  if (/usage limit|quota exceeded|rate limit|too many requests|429 Too Many Requests/i.test(detail))
    throw new MediaError(
      'art_limit',
      'The ChatGPT image allowance is temporarily unavailable. Retry the draft when the allowance renews.',
    );
  throw new MediaError(
    'art_unavailable',
    'Codex did not return a single generated illustration sheet. Check the worker’s ChatGPT image access and retry.',
  );
}
