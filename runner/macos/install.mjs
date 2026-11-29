#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { constants } from 'node:fs';
import { access, copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, delimiter } from 'node:path';
import { homedir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { studioOrigin } from '../http.mjs';

const home = homedir();
const base = join(home, 'Library/Application Support/Reel Studio');
const configPath = join(base, 'runner-config.json');
const agents = join(home, 'Library/LaunchAgents');
const label = 'com.reelstudio.runner';
const plist = join(agents, label + '.plist');
const domain = 'gui/' + process.getuid();
const runner = fileURLToPath(new URL('../', import.meta.url));
const current = join(base, 'current');
const supported = new Set([
  'REEL_STUDIO_URL', 'REEL_RUNNER_TOKEN', 'SITES_ACCESS_TOKEN', 'REEL_RUNNER_PUBLIC_URL',
  'LINQ_API_KEY', 'LINQ_ALLOWED_SENDERS', 'LINQ_LINE', 'LINQ_WEBHOOK_SECRET', 'LINQ_TRANSPORT', 'LINQ_START_AT',
  'META_APP_ID', 'META_APP_SECRET', 'META_LOGIN_CONFIG_ID', 'META_GRAPH_VERSION', 'META_CALLBACK_VIA_STUDIO', 'INSTAGRAM_HANDLE',
  'INSTAGRAM_USER_ID', 'INSTAGRAM_ACCESS_TOKEN', 'INSTAGRAM_ACCOUNTS_FILE', 'RUNNER_HOST', 'RUNNER_PORT', 'REEL_NARRATION',
]);
const help = 'Usage: node runner/macos/install.mjs install [--stdin] [--no-start] | configure --stdin [--no-start] | start | restart | stop | status\n--stdin reads one JSON object from a pipe. Omitted settings are preserved. Set a key to null to remove it.';

async function privateDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const s = await lstat(path);
  if (!s.isDirectory() || s.uid !== process.getuid() || (s.mode & 0o077))
    throw new Error('Use an owner-only private directory: ' + path);
}

async function writeAtomic(path, contents) {
  const temporary = path + '.' + randomUUID();
  try {
    await writeFile(temporary, contents, { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readConfig() {
  try {
    const s = await lstat(configPath);
    if (!s.isFile() || s.uid !== process.getuid() || (s.mode & 0o077))
      throw new Error('Configuration must be an owner-only regular file.');
    return JSON.parse(await readFile(configPath, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    if (e instanceof SyntaxError) throw new Error('Saved configuration contains invalid JSON.');
    throw e;
  }
}

async function readInput() {
  if (process.stdin.isTTY) throw new Error('Pipe a JSON object on stdin to keep credentials off the screen.');
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    if ((size += chunk.length) > 65536) throw new Error('Configuration exceeds 64 KiB.');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new Error('Expected a single JSON object on stdin.');
}

function mergeConfig(old, patch) {
  const merged = { ...old };
  for (const [k, v] of Object.entries(patch)) {
    if (!supported.has(k)) throw new Error('Unsupported configuration key. Use the runner environment settings.');
    if (v === null) delete merged[k];
    else if (typeof v !== 'string' || !v || /[\x00-\x1f\x7f]/.test(v))
      throw new Error(k + ' must be a nonempty single-line string or null.');
    else merged[k] = v;
  }
  if (!merged.REEL_RUNNER_TOKEN || !merged.REEL_STUDIO_URL) throw new Error('Provide REEL_STUDIO_URL and REEL_RUNNER_TOKEN.');
  try {
    merged.REEL_STUDIO_URL = studioOrigin(merged.REEL_STUDIO_URL);
    if (merged.REEL_RUNNER_PUBLIC_URL) merged.REEL_RUNNER_PUBLIC_URL = studioOrigin(merged.REEL_RUNNER_PUBLIC_URL);
  } catch {
    throw new Error('Studio and public runner URLs must be plain HTTPS origins (loopback HTTP is supported for local development).');
  }
  return merged;
}

async function executable(name) {
  if (isAbsolute(name)) {
    await access(name, constants.X_OK);
    return name;
  }
  for (const dir of (process.env.PATH || '').split(delimiter).filter(isAbsolute)) {
    const candidate = join(dir, name);
    try { await access(candidate, constants.X_OK); return candidate; } catch {}
  }
  throw new Error('Install ' + name + ' before installing the runner.');
}

function xml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function plistText(node, codex) {
  const dirs = [dirname(node), dirname(codex), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const env = { HOME: home, CODEX_BIN: codex, PATH: [...new Set(dirs)].join(delimiter), LANG: 'en_US.UTF-8' };
  if (process.env.CODEX_HOME && isAbsolute(process.env.CODEX_HOME)) env.CODEX_HOME = process.env.CODEX_HOME;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(join(current, 'service.mjs'))}</string></array>
  <key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => '<key>' + k + '</key><string>' + xml(v) + '</string>').join('')}</dict>
  <key>WorkingDirectory</key><string>${xml(base)}</string>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer><key>ExitTimeOut</key><integer>300</integer>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>/dev/null</string><key>StandardErrorPath</key><string>/dev/null</string>
</dict></plist>\n`;
}

function launch(...args) {
  const r = spawnSync('/bin/launchctl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: r.status === 0, out: r.stdout || '' };
}

function loaded() { return launch('print', domain + '/' + label); }

function runningPid(info) {
  if (!info.ok || !/^\s*state = running$/m.test(info.out)) return null;
  return /^\s*pid = (\d+)$/m.exec(info.out)?.[1] || null;
}

async function stop() {
  if (!loaded().ok) return;
  const removed = launch('bootout', domain + '/' + label);
  if (!removed.ok && loaded().ok) throw new Error('launchd could not stop the worker.');

  // bootout returns after SIGTERM. The label stays registered while the current job drains.
  const deadline = Date.now() + 310000;
  while (loaded().ok) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for the previous Mac worker to exit.');
    await wait(300);
  }
}

async function start() {
  await access(plist);
  if (!loaded().ok) {
    if (!launch('enable', domain + '/' + label).ok || !launch('bootstrap', domain, plist).ok)
      throw new Error('launchd could not start the worker. Run this command from the logged-in Mac user session.');
  }
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const pid = runningPid(loaded());
    if (pid) {
      await wait(1000);
      if (runningPid(loaded()) === pid) return;
    } else {
      await wait(250);
    }
  }
  throw new Error('The new Mac worker did not stay running. Check the runner configuration.');
}

async function stage(node) {
  const releases = join(base, 'releases');
  await privateDirectory(releases);
  const dst = await mkdtemp(join(releases, 'runner-'));
  try {
    for (const file of await readdir(runner))
      if (file.endsWith('.mjs') && !file.endsWith('.test.mjs')) await copyFile(join(runner, file), join(dst, file));
    await copyFile(join(runner, 'macos/service.mjs'), join(dst, 'service.mjs'));
    const mediaDir = join(dst, 'media');
    await mkdir(mediaDir, { mode: 0o700 });
    for (const file of await readdir(join(runner, 'media')))
      if ((file.endsWith('.mjs') && !file.endsWith('.test.mjs')) || ['audio-tags.py', 'package.json', 'package-lock.json'].includes(file))
        await copyFile(join(runner, 'media', file), join(mediaDir, file));
    await cp(join(runner, 'media/fonts'), join(mediaDir, 'fonts'), { recursive: true });
    await cp(join(runner, 'media/assets'), join(mediaDir, 'assets'), { recursive: true });
    const npm = await executable('npm');
    const env = { ...process.env, PATH: dirname(node) + delimiter + process.env.PATH };
    const result = spawnSync(npm, ['ci', '--no-audit', '--no-fund', '--omit=dev'], {
      cwd: mediaDir, env, stdio: 'ignore',
    });
    if (result.status !== 0) throw new Error('Could not install locked media dependencies. Check npm registry access and retry.');
    const browser = spawnSync(node, [
      join(mediaDir, 'node_modules/playwright-core/cli.js'), 'install', '--only-shell', 'chromium',
    ], { cwd: mediaDir, env, stdio: 'ignore', timeout: 240000 });
    if (browser.status !== 0) {
      console.warn('The public Reel player is unavailable. Video attachments and public preview information can still be used.');
    }
    const imports = spawnSync(node, ['--input-type=module', '-e', "await import('./media/index.mjs')"], { cwd: dst, stdio: 'ignore' });
    if (imports.status !== 0) throw new Error('Installed media dependencies could not be loaded.');
    return dst;
  } catch (error) {
    await rm(dst, { force: true, recursive: true });
    throw error;
  }
}

async function switchRelease(dst) {
  const temp = join(base, 'current-' + randomUUID());
  try {
    await symlink(dst, temp);
    await rename(temp, current);
  } finally {
    await rm(temp, { force: true });
  }
}

async function main() {
  process.umask(0o077);
  const [action, ...flags] = process.argv.slice(2);
  if (!action || action === '--help') { console.log(help); return; }
  if (process.platform !== 'darwin' || Number(process.versions.node.split('.')[0]) < 22)
    throw new Error('Use macOS and Node.js 22 or newer.');
  if (flags.some(f => !['--stdin', '--no-start'].includes(f)) ||
      (!['install', 'configure'].includes(action) && flags.length)) throw new Error(help);
  if (action === 'status') {
    const info = loaded();
    const state = /^\s*state = ([\w ]+)$/m.exec(info.out)?.[1] || 'loaded';
    const pid = /^\s*pid = (\d+)$/m.exec(info.out)?.[1];
    console.log(info.ok ? 'Mac runner ' + state + (pid ? ' (PID ' + pid + ')' : '') + '.' : 'Mac runner is stopped.');
    return;
  }
  if (['stop', 'start', 'restart'].includes(action)) {
    if (action === 'stop' && !launch('disable', domain + '/' + label).ok)
      throw new Error('launchd could not disable the worker at future logins.');
    if (action !== 'start') await stop();
    if (action !== 'stop') await start();
    console.log(action === 'stop' ? 'Mac runner stopped.' : 'Mac runner started.');
    return;
  }
  if (!['install', 'configure'].includes(action) || (action === 'configure' && !flags.includes('--stdin')))
    throw new Error(help);
  const patch = flags.includes('--stdin') ? await readInput() : {};
  await privateDirectory(base);
  await privateDirectory(join(base, 'state'));
  const config = mergeConfig(await readConfig(), patch);
  if (action === 'install') {
    const node = await realpath(process.execPath);
    const codex = await executable(process.env.CODEX_BIN || 'codex');
    const dst = await stage(node);
    await mkdir(agents, { recursive: true, mode: 0o700 });
    const next = join(base, 'candidate-' + randomUUID() + '.plist');
    try {
      await writeAtomic(next, plistText(node, codex));
      execFileSync('/usr/bin/plutil', ['-lint', next], { stdio: 'ignore' });
      await switchRelease(dst);
      await writeAtomic(plist, await readFile(next));
    } finally {
      await rm(next, { force: true });
    }
  } else {
    await access(plist);
    await readlink(current);
  }
  await writeAtomic(configPath, JSON.stringify(config, null, 2) + '\n');
  if (!flags.includes('--no-start')) {
    await stop();
    await start();
  }
  console.log(flags.includes('--no-start') ? 'Mac runner settings saved.' : 'Mac runner installed and started.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
