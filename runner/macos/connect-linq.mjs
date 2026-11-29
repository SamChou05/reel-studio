import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const cli = ['exec', '--yes', '--package=@linqapp/cli@2.8.0', '--', 'linq'];
const installer = fileURLToPath(new URL('./install.mjs', import.meta.url));

async function linqJson(args) {
  try {
    const { stdout } = await run('npm', [...cli, ...args, '--json'], { maxBuffer: 1024 * 1024 });
    return JSON.parse(stdout.trim());
  } catch {
    return null;
  }
}
function runChild(command, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: [input ? 'pipe' : 'inherit', 'inherit', 'inherit'] });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('Setup did not finish. You can run it again.')));
    if (input) child.stdin.end(JSON.stringify(input));
  });
}
async function connect() {
  const startedAt = new Date().toISOString();
  let session = await linqJson(['tokens', 'show']);
  if (!session?.token) {
    console.log('Sign in to Linq for a shared iMessage number. Enter the email code here.');
    await runChild('npm', [...cli, 'signup']);
    session = await linqJson(['tokens', 'show']);
  }
  if (!session?.token) throw new Error('Linq sign-in is incomplete.');
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  let sender, line;
  try {
    sender = (await prompt.question('Your own iMessage phone number, including country code (e.g. +14155550123): ')).replace(/[\s()-]/g, '');
    if (!/^\+[1-9]\d{6,14}$/.test(sender)) throw new Error('Use a phone number with its country code.');
    const existing = await linqJson(['contacts', 'list']);
    if (!existing?.contacts?.some(contact => contact.contactPhone === sender)) {
      const added = await linqJson(['contacts', 'add', sender]);
      if (!added?.contactPhone) throw new Error('Linq could not authorize this phone on your shared line. Check the contact in Linq and retry.');
      line = added.linqNumber;
    }
    if (!line) {
      const numbers = (await linqJson(['phonenumbers']))?.phone_numbers?.map(record => record.phone_number) || [];
      if (numbers.length === 1) line = numbers[0];
      else if (numbers.length > 1) {
        console.log('Your Linq numbers: ' + numbers.join(', '));
        line = (await prompt.question('Which number should receive Reel messages? ')).trim();
        if (!numbers.includes(line)) throw new Error('Choose a number from your Linq account.');
      }
    }
  } finally { prompt.close(); }
  if (!line) throw new Error('Your Linq account has no assigned iMessage number yet.');
  await runChild(process.execPath, [installer, 'configure', '--stdin'], {
    LINQ_API_KEY: session.token, LINQ_LINE: line, LINQ_ALLOWED_SENDERS: sender,
    LINQ_TRANSPORT: 'poll', LINQ_START_AT: startedAt
  });
  console.log('Text a Reel to ' + line + ' from your authorized phone. Include @yourhandle to choose a studio account, or send just the Reel for a suggestion.');
}
connect().catch(error => { console.error(error.message); process.exitCode = 1; });
