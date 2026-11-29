import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readLimited, studioOrigin } from './http.mjs';

const route = '/connect/instagram';
const permissions = [
  'pages_show_list',
  'pages_read_engagement',
  'instagram_basic',
  'instagram_content_publish',
];
const secret = () => randomBytes(32).toString('base64url');
const isId = (value) => typeof value === 'string' && /^\d{1,32}$/.test(value);
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

function ownerTicket(value, key) {
  if (!value || value.length > 2048) return null;
  const parts = value.split('.');
  if (parts.length !== 2 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return null;
  const actual = Buffer.from(parts[1], 'base64url');
  const expected = createHmac('sha256', key).update(parts[0]).digest();
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (
    parsed?.purpose !== 'instagram-connect' ||
    !Number.isInteger(parsed.exp) ||
    parsed.exp <= now ||
    parsed.exp > now + 305 ||
    typeof parsed.nonce !== 'string' ||
    !/^[a-z0-9-]{20,80}$/i.test(parsed.nonce)
  )
    return null;
  return parsed.nonce;
}

export function createInstagramOnboarding({ env, stateDir, studio, request = fetch }) {
  if (!env.META_APP_ID && !env.META_APP_SECRET && !env.META_LOGIN_CONFIG_ID) return null;
  if (
    !isId(env.META_APP_ID) ||
    !env.META_APP_SECRET ||
    !env.REEL_RUNNER_PUBLIC_URL ||
    (env.META_LOGIN_CONFIG_ID && !isId(env.META_LOGIN_CONFIG_ID))
  )
    throw new Error('Check META_APP_ID, META_APP_SECRET, META_LOGIN_CONFIG_ID and REEL_RUNNER_PUBLIC_URL.');
  const origin = studioOrigin(env.REEL_RUNNER_PUBLIC_URL);
  const returnTo = studioOrigin(studio);
  if (!/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/i.test(new URL(returnTo).hostname))
    throw new Error('Supply an exact workspace hostname for Instagram sign-in.');
  const connectUrl = origin + route;
  const viaStudio = env.META_CALLBACK_VIA_STUDIO === '1';
  if (viaStudio && (new URL(origin).hostname !== '127.0.0.1' || !returnTo.startsWith('https:'))) {
    throw new Error('The Mac login flow needs a loopback listener and an HTTPS workspace.');
  }
  const callback = viaStudio ? returnTo + '/api/instagram/callback' : connectUrl + '/callback';
  const version = env.META_GRAPH_VERSION || 'v24.0';
  if (!/^v\d+\.\d+$/.test(version)) throw new Error('Invalid META_GRAPH_VERSION.');
  const graph = 'https://graph.facebook.com/' + version + '/';
  const key = createHash('sha256').update(env.REEL_RUNNER_TOKEN).digest('hex');
  const accountsDir = join(stateDir, 'instagram');
  const ticketsDir = join(stateDir, 'connect-tickets');
  const sessions = new Map();
  const cookieName = origin.startsWith('https:') ? '__Secure-reel_connect' : 'reel_connect';
  const cookie = (value, age) =>
    cookieName +
    '=' +
    value +
    '; Max-Age=' +
    age +
    '; HttpOnly; SameSite=Lax; Path=' +
    route +
    (origin.startsWith('https:') ? '; Secure' : '');

  async function meta(path, params, token) {
    const url = new URL(graph + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (token)
      url.searchParams.set(
        'appsecret_proof',
        createHmac('sha256', env.META_APP_SECRET).update(token).digest('hex'),
      );
    const res = await request(url, {
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    const body = await res.json();
    if (!res.ok || body.error) throw new Error('Meta did not authorize this connection.');
    return body;
  }
  async function getChoices(code) {
    const app = { client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET };
    const short = await meta('oauth/access_token', { ...app, code, redirect_uri: callback });
    if (!short.access_token) throw new Error('Meta did not provide a user token.');
    const long = await meta('oauth/access_token', {
      ...app,
      grant_type: 'fb_exchange_token',
      fb_exchange_token: short.access_token,
    });
    if (!long.access_token) throw new Error('Meta did not extend the user token.');
    const granted = await meta('me/permissions', { limit: '100' }, long.access_token);
    const names = new Set(
      (granted.data || []).filter((item) => item.status === 'granted').map((item) => item.permission),
    );
    if (!permissions.every((name) => names.has(name))) throw new Error('Missing publishing permissions.');
    const seen = new Set(),
      choices = new Map();
    let after;
    do {
      const params = { fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '100' };
      if (after) params.after = after;
      const result = await meta('me/accounts', params, long.access_token);
      for (const page of result.data || []) {
        const ig = page.instagram_business_account;
        if (
          isId(ig?.id) &&
          /^[a-z0-9._]{1,30}$/i.test(ig.username) &&
          typeof page.access_token === 'string' &&
          page.access_token
        ) {
          choices.set(ig.id, {
            externalId: ig.id,
            handle: ig.username.toLowerCase(),
            pageName: page.name || '',
            accessToken: page.access_token,
          });
        }
      }
      after = result.paging?.next && result.paging?.cursors?.after;
      if (after && seen.has(after)) throw new Error('Invalid Meta paging cursor.');
      seen.add(after);
    } while (after);
    return choices;
  }

  function contentPolicy(formAction = "'self'") {
    return `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`;
  }

  function screen(res, status, title, message, form = '') {
    const style =
      'body{margin:4rem auto;padding:0 1.5rem;max-width:32rem;font:16px/1.5 system-ui;color:#181818;background:#fff}h1{font-size:1.5rem}a{color:inherit}label{display:block;padding:.6rem 0}button{background:#171717;color:white;border:0;border-radius:6px;padding:.7rem 1.2rem;font:inherit;cursor:pointer}';
    if (form) {
      // Send the real POST origin for CSRF validation without disclosing the callback query.
      res.setHeader('Referrer-Policy', 'strict-origin');
      // The browser checks form-action again when the POST redirects to the workspace.
      if (origin !== returnTo) {
        res.setHeader('Content-Security-Policy', contentPolicy("'self' " + returnTo));
      }
    }
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
        escape(title) +
        '</title><style>' +
        style +
        '</style><main><h1>' +
        escape(title) +
        '</h1><p>' +
        escape(message) +
        '</p>' +
        form +
        '<p><a href="' +
        escape(returnTo) +
        '">Back to Reel Studio</a></p></main></html>',
    );
  }

  async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', contentPolicy());
    const u = new URL(req.url, origin);
    const now = Date.now();
    for (const [id, entry] of sessions) if (entry.expires <= now) sessions.delete(id);
    try {
      if (req.method === 'GET' && u.pathname === route) {
        const nonce = ownerTicket(u.searchParams.get('ticket'), key);
        const invalid = () =>
          screen(res, 403, 'Open Reel Studio', 'Start a new Instagram connection from Accounts.');
        if (!nonce) return invalid();
        await mkdir(ticketsDir, { recursive: true, mode: 0o700 });
        try {
          await writeFile(join(ticketsDir, nonce), '', { flag: 'wx', mode: 0o600 });
        } catch (error) {
          if (error.code === 'EEXIST') return invalid();
          throw error;
        }
        const id = secret(),
          state = secret();
        sessions.set(id, { state, expires: now + 15 * 60 * 1000 });
        const dialog = new URL('https://www.facebook.com/' + version + '/dialog/oauth');
        dialog.search = new URLSearchParams({
          client_id: env.META_APP_ID,
          redirect_uri: callback,
          state,
          response_type: 'code',
          ...(env.META_LOGIN_CONFIG_ID
            ? { config_id: env.META_LOGIN_CONFIG_ID }
            : { scope: permissions.join(',') }),
        }).toString();
        res.writeHead(303, { Location: dialog.href, 'Set-Cookie': cookie(id, 900) }).end();
        return;
      }
      const id = (req.headers.cookie || '')
        .split(';')
        .map((s) => s.trim())
        .find((s) => s.startsWith(cookieName + '='))
        ?.slice(cookieName.length + 1);
      const session = sessions.get(id);
      if (!session)
        return screen(res, 403, 'Connection expired', 'Open Accounts in Reel Studio and connect again.');
      if (req.method === 'GET' && u.pathname === route + '/callback') {
        if (!session.state || u.searchParams.get('state') !== session.state)
          return screen(res, 403, 'Invalid sign-in request', 'Start a new connection from Reel Studio.');
        delete session.state;
        const code = u.searchParams.get('code');
        if (!code || u.searchParams.has('error')) {
          sessions.delete(id);
          return screen(res, 400, 'Instagram connection canceled', 'You can reopen Accounts and try again.');
        }
        const choices = await getChoices(code);
        if (!choices.size) {
          sessions.delete(id);
          return screen(
            res,
            422,
            'No eligible Instagram profiles',
            'Link a professional Instagram profile to a Facebook Page you manage, then grant access to that Page.',
          );
        }
        session.choices = choices;
        session.csrf = secret();
        const fields = [...choices.values()]
          .map(
            (account, index) =>
              '<label><input required type="radio" name="id" value="' +
              account.externalId +
              '"' +
              (index === 0 ? ' checked' : '') +
              '> @' +
              escape(account.handle) +
              ' · ' +
              escape(account.pageName) +
              '</label>',
          )
          .join('');
        return screen(
          res,
          200,
          'Choose an Instagram account',
          'Reel Studio will use this profile when you approve a draft for posting.',
          '<form method="post" action="' +
            route +
            '/select"><input type="hidden" name="csrf" value="' +
            session.csrf +
            '">' +
            fields +
            '<p><button>Connect account</button></p></form>',
        );
      }
      if (req.method === 'POST' && u.pathname === route + '/select') {
        if (req.headers.origin && req.headers.origin !== origin)
          return screen(res, 403, 'Invalid selection', 'Select the account again in Reel Studio.');
        if (!(req.headers['content-type'] || '').startsWith('application/x-www-form-urlencoded'))
          return screen(res, 415, 'Invalid selection', 'Use the account selection form.');
        const body = new URLSearchParams((await readLimited(req, 4096)).toString());
        const account = session.choices?.get(body.get('id'));
        if (!account || !session.csrf || body.get('csrf') !== session.csrf)
          return screen(res, 403, 'Invalid selection', 'Select the account again in Reel Studio.');
        sessions.delete(id);
        await mkdir(accountsDir, { recursive: true, mode: 0o700 });
        const file = join(accountsDir, account.externalId + '.json'),
          tmp = file + '.' + secret();
        const { pageName, ...credential } = account;
        await writeFile(tmp, JSON.stringify(credential), { mode: 0o600, flush: true });
        await rename(tmp, file);
        res.writeHead(303, { Location: returnTo + '/?accounts=1', 'Set-Cookie': cookie('', 0) }).end();
        return;
      }
      res.writeHead(404).end();
    } catch {
      screen(
        res,
        502,
        'Instagram connection incomplete',
        'Check the Meta app settings, publishing permissions and selected Facebook Page, then connect again.',
      );
    }
  }
  async function getAccounts() {
    let files;
    try {
      files = await readdir(accountsDir);
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    return Promise.all(
      files
        .filter((f) => /^\d{1,32}\.json$/.test(f))
        .map(async (f) => JSON.parse(await readFile(join(accountsDir, f), 'utf8'))),
    );
  }
  return { connectUrl, callback, handler, getAccounts };
}
