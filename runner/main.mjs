import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createStudio } from './http.mjs';
import { once } from 'node:events';
import { createLinq, listenForMessages } from './linq.mjs';
import { createLinqPoller } from './linq-poll.mjs';
import { configuredInstagram, instagramPublisher, publishJournal } from './instagram.mjs';
import { createInstagramOnboarding } from './instagram-oauth.mjs';
import { runJob } from './jobs.mjs';
import * as media from './media/index.mjs';

const env = process.env;
const studio = createStudio(env);
const manualAccounts = await configuredInstagram(env);
const stateDir = env.REEL_RUNNER_STATE_DIR || join(homedir(), '.local', 'state', 'reel-studio');
const journal = publishJournal(join(stateDir, 'publishing'));
const onboarding = createInstagramOnboarding({ env, stateDir, studio: studio.origin });
const linq = env.LINQ_API_KEY ? createLinq(env.LINQ_API_KEY) : null;
if (!linq && env.LINQ_WEBHOOK_SECRET) throw new Error('Set LINQ_API_KEY when enabling the Linq webhook.');
const transport = env.LINQ_TRANSPORT || 'webhook';
if (!['webhook', 'poll'].includes(transport)) throw new Error('Set LINQ_TRANSPORT to webhook or poll.');
const webhook = transport === 'webhook' ? linq : null;
const poller = linq && transport === 'poll' ? await createLinqPoller({ env, stateDir, studio, linq }) : null;
const server = webhook || onboarding ? listenForMessages({ env, studio, linq: webhook, onboarding }) : null;
if (server) await once(server, 'listening');
poller?.start();
console.log(
  'Reel worker started for ' +
    studio.origin +
    '. iMessage ' +
    (linq ? 'configured' : 'off') +
    '. Instagram sign-in ' +
    (onboarding ? 'configured' : 'off') +
    '.',
);
let stopped = false;
function stop() {
  stopped = true;
  poller?.stop();
  server?.close();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
while (!stopped) {
  try {
    const connected = onboarding ? await onboarding.getAccounts() : [];
    const accounts = [...new Map([...manualAccounts, ...connected].map((a) => [a.externalId, a])).values()];
    const publishingAccounts = accounts.map(({ handle, externalId }) => ({
      platform: 'instagram',
      handle,
      externalId,
    }));
    const publisher = instagramPublisher({
      accounts,
      version: env.META_GRAPH_VERSION || 'v24.0',
      journal,
      appSecret: env.META_APP_SECRET,
    });
    const { job } = await studio.post('/api/worker/claim', {
      messaging: Boolean((webhook && server?.listening) || poller?.healthy),
      messagingLine: env.LINQ_LINE || '',
      accountLearning:true,
      renderHost: process.platform === 'darwin' ? 'mac' : 'server',
      publishingAccounts,
      instagramConnectUrl: onboarding?.connectUrl,
    });
    if (job) {
      await runJob({ job, studio, linq, publisher, media });
      continue;
    }
    await wait(3000);
  } catch (error) {
    console.error('Worker queue unavailable: ' + error.message);
    await wait(10000);
  }
}
