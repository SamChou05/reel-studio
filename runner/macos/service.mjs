// launchd starts this outside the checkout. Environment values stay out of the plist and process arguments.
import { lstat, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

process.umask(0o077);
const base = join(homedir(), 'Library/Application Support/Reel Studio');
const configPath = join(base, 'runner-config.json');
for (const [path, dir] of [[base, true], [configPath, false]]) {
  const s = await lstat(path);
  if (!(dir ? s.isDirectory() : s.isFile()) || s.uid !== process.getuid() || (s.mode & 0o077))
    throw new Error('Invalid private worker configuration permissions.');
}
const config = JSON.parse(await readFile(configPath, 'utf8'));
const inheritedKeys = new Set(['HOME', 'PATH', 'CODEX_BIN', 'CODEX_HOME', 'TMPDIR', 'LANG', 'USER', 'LOGNAME']);
for (const key of Object.keys(process.env)) if (!inheritedKeys.has(key)) delete process.env[key];
Object.assign(process.env, config, { REEL_RUNNER_STATE_DIR: join(base, 'state') });
process.chdir(dirname(fileURLToPath(import.meta.url)));
await import('./main.mjs');
