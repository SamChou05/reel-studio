import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const domain = 'gui/' + process.getuid?.();
const hasGui = process.platform === 'darwin' &&
  spawnSync('/bin/launchctl', ['print', domain], { stdio: 'ignore' }).status === 0;

test('reinstall, configure and restart replace a running launchd worker and pick up its new credentials', {
  skip: !hasGui && 'requires a logged-in macOS user session',
  timeout: 150000,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'reel-launchd-test-'));
  const fixture = join(root, 'runner');
  const home = join(root, 'home');
  const label = 'com.reelstudio.runner.test-' + process.pid;
  const target = domain + '/' + label;
  const claims = [];
  let pending;
  let holdNextClaim = false;
  const server = createServer((request, response) => {
    if (request.url !== '/api/worker/claim') return response.writeHead(404).end();
    claims.push(request.headers.authorization);
    const reply = () => response.writeHead(200, { 'content-type': 'application/json' }).end('{"job":null}');
    if (holdNextClaim) {
      holdNextClaim = false;
      pending = reply;
    } else {
      reply();
    }
  });
  t.after(async () => {
    pending?.();
    spawnSync('/bin/launchctl', ['bootout', target], { stdio: 'ignore' });
    server.closeAllConnections();
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const source = fileURLToPath(new URL('../', import.meta.url));
  await mkdir(join(fixture, 'macos'), { recursive: true });
  await mkdir(home);
  for (const entry of await readdir(source)) {
    if (entry.endsWith('.mjs') && !entry.endsWith('.test.mjs'))
      await copyFile(join(source, entry), join(fixture, entry));
  }
  await symlink(join(source, 'media'), join(fixture, 'media'));
  await copyFile(join(source, 'macos/service.mjs'), join(fixture, 'macos/service.mjs'));
  const installer = join(fixture, 'macos/install.mjs');
  const code = await readFile(join(source, 'macos/install.mjs'), 'utf8');
  const productionLabel = "const label = 'com.reelstudio.runner';";
  assert.ok(code.includes(productionLabel), 'isolate the launchd name before running the fixture');
  await writeFile(installer, code.replace(productionLabel, 'const label = ' + JSON.stringify(label) + ';'));

  const run = (action, config) => new Promise((resolve, reject) => {
    const args = [installer, action];
    if (config) args.push('--stdin');
    const child = spawn(process.execPath, args, {
      env: { ...process.env, HOME: home, CODEX_HOME: join(home, '.codex') },
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let error = '';
    child.stderr.setEncoding('utf8').on('data', s => { error += s; });
    child.once('error', reject);
    child.once('close', status => status === 0 ? resolve() : reject(new Error(action + ' failed: ' + error)));
    child.stdin.end(config ? JSON.stringify(config) : '');
  });
  async function until(check) {
    for (let i = 0; i < 120; i++) {
      if (check()) return;
      await wait(100);
    }
    assert.fail('timed out waiting for the worker claim');
  }
  function pid() {
    const status = spawnSync('/bin/launchctl', ['print', target], { encoding: 'utf8' });
    assert.equal(status.status, 0);
    assert.match(status.stdout, /^\s*state = running$/m);
    const match = /^\s*pid = (\d+)$/m.exec(status.stdout);
    assert.ok(match);
    return Number(match[1]);
  }
  const token = 'fixture-initial';
  await run('install', {
    REEL_STUDIO_URL: 'http://127.0.0.1:' + server.address().port,
    REEL_RUNNER_TOKEN: token,
  });
  await until(() => claims.includes('Bearer ' + token));
  let previousPid = pid();
  for (const [action, newToken] of [['configure', 'fixture-configured'], ['restart', 'fixture-configured'], ['install', 'fixture-reinstalled']]) {
    holdNextClaim = true;
    await until(() => Boolean(pending));
    const held = pending;
    pending = undefined;
    // Leave the old worker inside a request while bootout signals it.
    const next = run(action, action === 'restart' ? undefined : { REEL_RUNNER_TOKEN: newToken });
    await wait(1800);
    const index = claims.length;
    held();
    await next;
    const nextPid = pid();
    assert.notEqual(previousPid, nextPid, action + ' returned the terminating PID');
    previousPid = nextPid;
    await until(() => claims.slice(index).includes('Bearer ' + newToken));
  }
  await run('stop');
  assert.notEqual(spawnSync('/bin/launchctl', ['print', target], { stdio: 'ignore' }).status, 0);
});
