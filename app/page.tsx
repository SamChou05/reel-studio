'use client';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Clapperboard,
  Film,
  Link2,
  Plus,
  Users,
  Plug,
} from 'lucide-react';
import {
  AccountScreen,
  NewReference,
  ReferenceDetail,
  type RunAction,
} from './components/forms';
import { DraftEditor } from './components/draft-editor';
import { SocialConnections } from './components/social-connections';
import {
  type Studio,
  StudioError,
  api,
  agentNumber,
  accountLabel,
  accountName,
  exampleAccountId,
  draftStatus,
  sourceStatus,
  sourceTitle,
  initials,
  shortDate,
} from './components/studio-model';
import './studio.css';

function params() {
  return typeof window === 'undefined' ? '' : window.location.search;
}
const ident = (s: string) => encodeURIComponent(s);
function Empty({
  icon,
  title,
  body,
  children,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="symbol">{icon}</div>
      <h2>{title}</h2>
      <p>{body}</p>
      {children && <div className="inline">{children}</div>}
    </div>
  );
}
function VideoThumbnail({ id }: { id: string }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!frame.current || !('IntersectionObserver' in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '150px' },
    );
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  return (
    <span className="media-icon cover" ref={frame}>
      {visible && (
        <video
          muted
          playsInline
          preload="metadata"
          aria-hidden="true"
          src={'/api/media/' + ident(id)}
          onLoadedMetadata={(e) => {
            const video = e.currentTarget;
            if (Number.isFinite(video.duration) && video.duration > 0)
              video.currentTime = Math.min(1, video.duration / 3);
          }}
          onSeeked={() => setReady(true)}
          onError={() => setReady(false)}
        />
      )}
      {!ready && <Film className="ico" />}
    </span>
  );
}
function Connection({
  studio,
  busy,
  run,
}: {
  studio: Studio;
  busy: boolean;
  run: RunAction;
}) {
  const [token, setToken] = useState(''),
    [copied, setCopied] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const number = agentNumber(studio.worker);
  const mac = studio.worker.renderHost === 'mac';
  const pair = () =>
    void run(async () => {
      setToken('');
      setCopied(false);
      const data = await api<{ token: string }>('/api/pair', 'POST', {});
      setToken(data.token);
      setConfirmReplace(false);
    });
  return (
    <div className="detail narrow">
      <div className="review-note">
        <strong>{mac ? 'Mac renderer' : 'Renderer'}</strong>
        <p>{studio.worker.online ? 'Connected' : 'Offline'}</p>
      </div>
      <div className="review-note">
        <strong>iMessage</strong>
        <p>{studio.worker.messaging ? 'Connected' : 'Not connected'}</p>
        {number && (
          <p>
            <a className="link" href={'sms:' + number}>
              Text your agent
            </a>{' '}
            · {number}
          </p>
        )}
        {!studio.worker.messaging && (
          <p className="subtle">
            {studio.worker.renderHost === 'server' ? (
              <>
                Connect your Linq number using the iMessage setup in{' '}
                <code>runner/README.md</code>.
              </>
            ) : (
              <>
                On your Mac, open <strong>Connect iMessage.command</strong> in
                the project’s <code>runner/macos</code> folder.
              </>
            )}
          </p>
        )}
      </div>
      <div className="detail-head">
        <h2>Pair your agent</h2>
        <p className="subtle">
          Use a pairing token to connect your renderer to this workspace.
        </p>
      </div>
      {token ? (
        <div className="form">
          <label className="field">
            Pairing token
            <input
              readOnly
              value={token}
              autoComplete="off"
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          <div className="form-actions">
            <button
              className="btn"
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(token);
                  setCopied(true);
                })
              }
            >
              {copied ? 'Copied' : 'Copy token'}
            </button>
            <button
              className="quiet"
              onClick={() => {
                setToken('');
                setCopied(false);
              }}
            >
              Hide token
            </button>
          </div>
        </div>
      ) : confirmReplace ? (
        <div className="inset">
          <strong>Replace the pairing token?</strong>
          <p className="subtle">
            This disconnects the paired renderer. Pair it again with the new
            token to resume processing.
          </p>
          <div className="form-actions">
            <button className="btn" disabled={busy} onClick={pair}>
              Confirm replacement
            </button>
            <button
              className="quiet"
              disabled={busy}
              onClick={() => setConfirmReplace(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              studio.worker.online ? setConfirmReplace(true) : pair()
            }
          >
            {studio.worker.online
              ? 'Replace pairing token'
              : 'Create pairing token'}
          </button>
        </div>
      )}
    </div>
  );
}

export default function Home() {
  const [query, setQuery] = useState(''),
    [studio, setStudio] = useState<Studio | null>(null),
    [loadError, setLoadError] = useState<StudioError | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const seq = useRef(0),
    lock = useRef(false);
  const refresh = useCallback(async () => {
    const request = ++seq.current;
    try {
      const value = await api<Studio>('/api/studio');
      if (seq.current === request) {
        setStudio(value);
        setLoadError(null);
      }
    } catch (e) {
      if (seq.current === request)
        setLoadError(
          e instanceof StudioError
            ? e
            : new StudioError('Could not reach the workspace.'),
        );
      throw e;
    }
  }, []);
  useEffect(() => {
    const pop = () => {
      setQuery(params());
      setError('');
    };
    pop();
    const sync = () => void refresh().catch(() => {});
    sync();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !lock.current) sync();
    }, 6500);
    window.addEventListener('popstate', pop);
    window.addEventListener('focus', sync);
    return () => {
      clearInterval(interval);
      window.removeEventListener('popstate', pop);
      window.removeEventListener('focus', sync);
    };
  }, [refresh]);
  const go = useCallback((q: string) => {
    if (q !== window.location.search)
      window.history.pushState(null, '', window.location.pathname + q);
    setQuery(q);
    setError('');
    window.scrollTo(0, 0);
  }, []);
  const run: RunAction = async (effect) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await effect();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Something went wrong. Try again.',
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const q = new URLSearchParams(query);
  const raw = q.get('accounts') === '1' ? 'accounts' : q.get('view');
  const accountId = q.get('account'),
    draftId = q.get('draft'),
    refId = q.get('ref'),
    creation = q.get('new');
  const main =
    creation === 'reference' || refId || raw === 'references'
      ? 'references'
      : creation === 'account' || accountId || raw === 'accounts'
        ? 'accounts'
        : raw === 'connections'
          ? 'connections'
          : 'drafts';
  const filter = q.get('channel') || '',
    sent = q.get('tab') === 'sent';
  const currentDraft = studio?.drafts.find((d) => d.id === draftId),
    requestedRef = studio?.references.find((r) => r.id === refId),
    currentRef = requestedRef?.combinedInto ? studio?.references.find(r=>r.id===requestedRef.combinedInto) : requestedRef,
    currentAccount = studio?.accounts.find((a) => a.id === accountId);
  const detail = !!(
    creation ||
    draftId ||
    refId ||
    accountId ||
    main === 'connections'
  );
  const names = {
    drafts: 'Drafts',
    references: 'References',
    accounts: 'Accounts',
    connections: 'Connections',
  };
  const heading =
    creation === 'reference'
      ? 'New reference'
      : creation === 'account'
        ? 'New account'
        : draftId
          ? 'Edit draft'
          : refId
            ? 'Reference'
            : accountId
              ? accountId === exampleAccountId
                ? 'Example account profile'
                : 'Account profile'
              : names[main];
  const back = main === 'connections' ? '?view=accounts' : '?view=' + main;
  const enterRef = () =>
    go('?new=reference' + (filter ? '&channel=' + ident(filter) : ''));
  const common = { busy, run, go, refresh };
  const example = () =>
    void run(async () => {
      await api('/api/example', 'POST', {});
      await refresh();
      go('?view=drafts');
    });
  const channelFilter = (value: string, tab = sent) => {
    const nav = new URLSearchParams();
    nav.set('view', 'drafts');
    if (tab) nav.set('tab', 'sent');
    if (value) nav.set('channel', value);
    go('?' + nav);
  };
  function library(s: Studio) {
    const scoped = s.drafts.filter((d) => !filter || d.accountId === filter);
    const drafts = scoped.filter((d) => d.status !== 'published'),
      published = scoped.filter((d) => d.status === 'published');
    const list = sent ? published : drafts;
    return (
      <>
        <div className="toolbar">
          <div className="tabs" aria-label="Draft status">
            <button
              className="tab"
              aria-pressed={!sent}
              onClick={() => channelFilter(filter, false)}
            >
              Drafts<span className="count">{drafts.length}</span>
            </button>
            <button
              className="tab"
              aria-pressed={sent}
              onClick={() => channelFilter(filter, true)}
            >
              Sent<span className="count">{published.length}</span>
            </button>
          </div>
          <select
            className="filter"
            aria-label="Filter drafts by account"
            value={filter}
            onChange={(e) => channelFilter(e.target.value)}
          >
            <option value="">All accounts</option>
            {s.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {accountName(a)}
              </option>
            ))}
          </select>
        </div>
        {list.length > 0 ? (
          <div className="list">
            {list.map((d) => {
              const a = s.accounts.find((i) => i.id === d.accountId);
              return (
                <button
                  className="entry"
                  key={d.id}
                  onClick={() => go('?draft=' + ident(d.id))}
                >
                  <span className="entry-text">
                    <span className="row-meta">
                      {accountLabel(a)}
                      <span>·</span>
                      {shortDate(d.createdAt)}
                      {d.soundtrackLabel && <><span>·</span>{d.soundtrackLabel}</>}
                    </span>
                    <strong className="entry-title">
                      {d.title || 'Untitled draft'}
                    </strong>
                    {d.caption && (
                      <span className="row-preview">{d.caption}</span>
                    )}
                    <span
                      className={
                        'state' +
                        (d.status.includes('failed') ? ' attention' : '')
                      }
                    >
                      {draftStatus[d.status]}
                    </span>
                  </span>
                  <span className="entry-end">
                    {d.mediaId ? (
                      <VideoThumbnail id={d.mediaId} key={d.mediaId} />
                    ) : (
                      <span className="media-icon">
                        <Film className="ico" />
                      </span>
                    )}
                    <ChevronRight className="ico" />
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <Empty
            icon={<Film className="ico" />}
            title={sent ? 'No sent posts yet' : 'No drafts yet'}
            body={
              sent
                ? 'Published posts for this selection appear here.'
                : 'Send a reference to start a draft for one of your accounts.'
            }
          >
            {!sent && s.exampleAvailable && (
              <button className="quiet" disabled={busy} onClick={example}>
                Load an example
                <ChevronRight className="ico" />
              </button>
            )}
          </Empty>
        )}
      </>
    );
  }
  function content(s: Studio) {
    if (creation === 'account') {
      const item = s.worker.publishingAccounts?.find(
        (a) => a.externalId === q.get('import'),
      );
      const prefill = item
        ? {
            name: item.handle.replace(/^@/, ''),
            handle: item.handle,
            platform: item.platform,
          }
        : undefined;
      return (
        <AccountScreen
          key={'new' + (item?.externalId || '')}
          studio={s}
          imported={prefill}
          {...common}
        />
      );
    }
    if (creation === 'reference')
      return (
        <NewReference
          key={'new-ref' + filter}
          accounts={s.accounts}
          worker={s.worker}
          preferred={s.accounts.some((a) => a.id === filter) ? filter : ''}
          {...common}
        />
      );
    if (draftId)
      return currentDraft ? (
        <DraftEditor
          key={currentDraft.id}
          draft={currentDraft}
          account={s.accounts.find((a) => a.id === currentDraft.accountId)}
          worker={s.worker}
          {...common}
        />
      ) : (
        <p>This draft is unavailable.</p>
      );
    if (refId)
      return currentRef ? (
        <ReferenceDetail
          key={currentRef.id}
          item={currentRef}
          studio={s}
          {...common}
        />
      ) : (
        <p>This reference is unavailable.</p>
      );
    if (accountId)
      return currentAccount ? (
        <AccountScreen
          key={accountId}
          studio={s}
          account={currentAccount}
          {...common}
        />
      ) : (
        <p>This account profile is unavailable.</p>
      );
    if (main === 'connections')
      return <Connection studio={s} busy={busy} run={run} />;
    if (main === 'accounts')
      return (
        <>
          {q.has('saved') && (
            <p className="notice" role="status">
              Account profile saved.
            </p>
          )}
          {s.accounts.length ? (
            <div className="list">
              {s.accounts.map((a) => (
                <button
                  className="entry"
                  key={a.id}
                  onClick={() => go('?account=' + ident(a.id))}
                >
                  <span className="entry-left">
                    <span className="monogram">{initials(a.name)}</span>
                    <span className="entry-text">
                      <strong className="entry-title">{accountName(a)}</strong>
                      <span className="row-meta">{accountLabel(a)}</span>
                    </span>
                  </span>
                  <span className="entry-end">
                    <ChevronRight className="ico" />
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <Empty
              icon={<Users className="ico" />}
              title="No accounts yet"
              body="An account profile tells your agent who to make videos for and how they should sound."
            />
          )}
          <SocialConnections studio={s} busy={busy} run={run} go={go} />
          <div className="form-actions" style={{ marginTop: 24 }}>
            <button className="quiet" onClick={() => go('?view=connections')}>
              <Plug className="ico" />
              Agent connections
            </button>
          </div>
        </>
      );
    if (main === 'references')
      return s.references.length ? (
        <div className="list">
          {s.references.filter(item=>!item.combinedInto).map((item) => (
            <button
              className="entry"
              key={item.id}
              onClick={() => go('?ref=' + ident(item.id))}
            >
              <span className="entry-text">
                <span className="row-meta">
                  {item.source === 'imessage' ? 'iMessage' : 'Web app'} ·{' '}
                  {shortDate(item.createdAt)}
                </span>
                <strong className="entry-title">{sourceTitle(item)}</strong>
                <span className="state">{sourceStatus[item.status]}</span>
              </span>
              <ChevronRight className="ico" />
            </button>
          ))}
        </div>
      ) : (
        <Empty
          icon={<Link2 className="ico" />}
          title="No references yet"
          body="Add a video link, a file, or a direction for your agent."
        />
      );
    return library(s);
  }
  return (
    <main className="studio">
      <aside className="side">
        <div className="brand">
          <span className="brand-mark">
            <Clapperboard className="ico" />
          </span>
          Video studio
        </div>
        <nav className="nav" aria-label="Workspace">
          {(
            [
              { key: 'drafts', Icon: Film },
              { key: 'references', Icon: Link2 },
              { key: 'accounts', Icon: Users },
            ] as const
          ).map(({ key, Icon }) => (
            <button
              key={key}
              className="navbtn"
              aria-current={main === key ? 'page' : undefined}
              onClick={() => go('?view=' + key)}
            >
              <Icon className="ico" />
              {names[key]}
            </button>
          ))}
        </nav>
        {!!studio?.accounts.length && (
          <section className="side-channels" aria-label="Filter by account">
            <h2 className="side-section">Accounts</h2>
            {studio.accounts.slice(0, 8).map((a) => (
              <button
                className="channel-link"
                key={a.id}
                onClick={() => channelFilter(a.id, false)}
              >
                <span className="monogram">{initials(a.name)}</span>
                <span>{accountName(a)}</span>
              </button>
            ))}
            {studio.accounts.length > 8 && (
              <button className="quiet" onClick={() => go('?view=accounts')}>
                View all accounts
              </button>
            )}
          </section>
        )}
      </aside>
      <div className="work">
        <header className="top">
          <div className="top-inner">
            {detail && (
              <button
                className="back"
                aria-label={
                  'Back to ' + (main === 'connections' ? 'accounts' : main)
                }
                onClick={() => go(back)}
              >
                <ArrowLeft className="ico" />
              </button>
            )}
            <h1>{heading}</h1>
          </div>
          {!detail &&
            studio &&
            (main === 'accounts' ? (
              <button
                className="btn primary"
                onClick={() => go('?new=account')}
              >
                <Plus className="ico" />
                Add account
              </button>
            ) : (
              <button className="btn primary" onClick={enterRef}>
                <Plus className="ico" />
                New reference
              </button>
            ))}
        </header>
        <div className="page">
          {error && (
            <div className="notice error" role="alert">
              {error}
            </div>
          )}
          {loadError && (
            <div className="notice error" role="alert">
              {loadError.status === 401 ? (
                <a
                  className="link"
                  href={
                    '/signin-with-chatgpt?return_to=' +
                    encodeURIComponent('/' + query)
                  }
                >
                  Sign in to open your workspace
                </a>
              ) : (
                <>
                  {loadError.message}{' '}
                  <button
                    className="quiet"
                    onClick={() => void refresh().catch(() => {})}
                  >
                    Retry
                  </button>
                </>
              )}
            </div>
          )}
          {studio && loadError?.status !== 401
            ? content(studio)
            : !loadError && (
                <p className="subtle" role="status">
                  Loading workspace…
                </p>
              )}
        </div>
      </div>
    </main>
  );
}
