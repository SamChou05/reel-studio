'use client';
import { useState } from 'react';
import {
  type Studio,
  type Platform,
  platforms,
  api,
  safeUrl,
} from './studio-model';
import type { RunAction } from './forms';

const metaDeveloperLogin =
  'https://business.facebook.com/business/loginpage/?next=https%3A%2F%2Fdevelopers.facebook.com%2Fapps%2F';

const signup: Record<Platform, string> = {
  instagram: 'https://www.instagram.com/accounts/emailsignup/',
  youtube: 'https://www.youtube.com/create_channel',
  tiktok: 'https://www.tiktok.com/signup',
};
export function CreateSocialAccount({ platform }: { platform: Platform }) {
  return (
    <p className="subtle">
      Need a new channel?{' '}
      <a
        className="link"
        href={signup[platform]}
        target="_blank"
        rel="noopener noreferrer"
      >
        {platform === 'instagram'
          ? 'Create an Instagram account'
          : platform === 'youtube'
            ? 'Create a YouTube channel'
            : 'Create a TikTok account'}
      </a>
      {platform === 'instagram'
        ? ', switch it to a creator or business account, then connect it to this studio profile.'
        : ' on the platform.'}
    </p>
  );
}
export function SocialConnections({
  studio,
  busy,
  run,
  go,
  connected,
  showImports = true,
}: {
  studio: Studio;
  busy: boolean;
  run: RunAction;
  go: (q: string) => void;
  connected?: boolean;
  showImports?: boolean;
}) {
  const [details, setDetails] = useState(false);
  const [callbackUrl, setCallbackUrl] = useState('');
  const imported = (studio.worker.publishingAccounts || []).filter(
    (candidate) =>
      !studio.accounts.some(
        (a) =>
          a.platform === candidate.platform &&
          a.handle.replace(/^@/, '').toLowerCase() ===
            candidate.handle.replace(/^@/, '').toLowerCase(),
      ),
  );
  const connect = () =>
    void run(async () => {
      const response = await api<{ url: string }>(
        '/api/connect/instagram',
        'POST',
        {},
      );
      const destination = safeUrl(response.url);
      if (!destination)
        throw new Error('The runner returned an invalid sign-in link.');
      window.location.assign(destination);
    });
  return (
    <section className="detail">
      <div className="review-note">
        <strong>Instagram publishing</strong>
        {connected ? (
          <p className="subtle">
            This profile matches a connected Instagram account.
          </p>
        ) : (
          <p className="subtle">
            Connect a creator or business account to publish directly.
          </p>
        )}
        {studio.worker.instagramConnectAvailable ? (
          <>
            {studio.worker.instagramConnectOnMac && (
              <p className="subtle">Connect on the Mac running Reel Studio.</p>
            )}
            <div>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={connect}
              >
                {connected
                  ? 'Connect another Instagram account'
                  : 'Connect Instagram'}
              </button>
            </div>
          </>
        ) : (
          <>
            <div>
              <button
                type="button"
                className="quiet"
                aria-expanded={details}
                onClick={() => {
                  if (!details && window.location.protocol === 'https:') {
                    setCallbackUrl(new URL('/api/instagram/callback', window.location.origin).href);
                  }
                  setDetails(!details);
                }}
              >
                {details ? 'Hide setup' : 'Publishing setup'}
              </button>
            </div>
            {details &&
              (studio.worker.renderHost !== 'server' ||
              studio.worker.instagramConnectOnMac ? (
                <div>
                  <p className="subtle">
                    <a className="link" href={metaDeveloperLogin} target="_blank" rel="noopener noreferrer">Sign in to Meta for Developers</a>{' '}
                    with the Facebook account that manages the Page linked to your professional Instagram account.
                  </p>
                  {callbackUrl && (
                    <p className="subtle">
                      Add this to your Meta app’s valid OAuth redirect URIs.<br />
                      <code style={{ overflowWrap: 'anywhere' }}>{callbackUrl}</code>
                    </p>
                  )}
                  <p className="subtle">
                    On the Mac running Reel Studio, open <strong>Connect Instagram.command</strong> in <code>runner/macos</code> and enter your Meta app credentials.
                  </p>
                </div>
              ) : (
                <p className="subtle">
                  On your paired runner, set <code>REEL_RUNNER_PUBLIC_URL</code>
                  , <code>META_APP_ID</code>, <code>META_APP_SECRET</code> and,
                  if needed, <code>META_LOGIN_CONFIG_ID</code>. Enable content
                  publishing in your Meta app and register the runner callback.
                  See <code>runner/README.md</code> in your installation.{' '}
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => go('?view=connections')}
                  >
                    Agent connections
                  </button>
                </p>
              ))}
          </>
        )}
        {!connected && <CreateSocialAccount platform="instagram" />}
      </div>
      {showImports && imported.length > 0 && (
        <section className="inset">
          <h3>Available to import</h3>
          {imported.map((item) => (
            <div className="inline" key={item.platform + ':' + item.externalId}>
              <span>
                {item.handle} · {platforms[item.platform]}
              </span>
              <button
                className="btn"
                type="button"
                onClick={() =>
                  go(
                    '?new=account&import=' +
                      encodeURIComponent(item.externalId),
                  )
                }
              >
                Import profile
              </button>
            </div>
          ))}
        </section>
      )}
    </section>
  );
}
