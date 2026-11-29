'use client';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Plus, ArrowRight } from 'lucide-react';
import AccountMemory from './account-memory';
import { CreateSocialAccount, SocialConnections } from './social-connections';
import { isTrainingAccount } from '../../runner/media/model-training-topic.mjs';
import {
  type Account,
  type Brief,
  type Platform,
  type Source,
  type Inspection,
  type Studio,
  agentNumber,
  platforms,
  api,
  safeUrl,
  sourceTitle,
  accountLabel,
  accountName,
  sourceStatus,
  shortDate,
  timecode,
} from './studio-model';

export type RunAction = (effect: () => Promise<void>) => Promise<void>;
type Common = {
  busy: boolean;
  run: RunAction;
  go: (query: string) => void;
  refresh: () => Promise<void>;
};
const blank: Brief = {
  name: '',
  handle: '',
  platform: 'instagram',
  about: '',
  tone: '',
};

export function BriefForm({
  initial,
  submit,
  action,
  busy,
  suggested = false,
  extra,
}: {
  initial?: Partial<Brief>;
  submit: (brief: Brief) => void;
  action: string;
  busy: boolean;
  suggested?: boolean;
  extra?: ReactNode | ((platform: Platform) => ReactNode);
}) {
  const handleHint = useId();
  const [form, setForm] = useState<Brief>({
    ...blank,
    name: initial?.name || blank.name,
    handle: initial?.handle || blank.handle,
    platform: initial?.platform || blank.platform,
    about: initial?.about || blank.about,
    tone: initial?.tone || blank.tone,
    visualMode: initial?.visualMode || 'reference',
  });
  function field(name: keyof Brief, value: string) {
    setForm((previous) => ({ ...previous, [name]: value }));
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        submit({ ...form, name: form.name.trim() });
      }}
    >
      <label className="field">
        Account name
        <input
          required
          maxLength={100}
          value={form.name}
          onChange={(e) => field('name', e.target.value)}
          placeholder="e.g. Orbit Notes"
        />
      </label>
      <div className="pair">
        <label className="field">
          Platform
          <select
            value={form.platform}
            onChange={(e) => field('platform', e.target.value as Platform)}
          >
            {Object.entries(platforms).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          {suggested ? 'Suggested handle' : 'Handle'}
          <input
            aria-label={suggested ? 'Suggested handle' : 'Handle'}
            aria-describedby={suggested ? handleHint : undefined}
            value={form.handle}
            maxLength={65}
            onChange={(e) => field('handle', e.target.value)}
            placeholder="@account"
          />
          {suggested && (
            <small id={handleHint}>
              Only {platforms[form.platform]} can confirm availability during
              signup.
            </small>
          )}
        </label>
      </div>
      <label className="field">
        What is this account about?
        <textarea
          required
          maxLength={1000}
          value={form.about}
          rows={3}
          onChange={(e) => field('about', e.target.value)}
          placeholder="Topics, audience and recurring formats"
        />
      </label>
      <label className="field">
        Tone of voice
        <textarea
          maxLength={1000}
          value={form.tone}
          rows={2}
          onChange={(e) => field('tone', e.target.value)}
          placeholder="How the opening, captions and pacing should feel"
        />
      </label>
      <label className="field">
        Visual style
        <select
          value={form.visualMode}
          onChange={(e) => field('visualMode', e.target.value)}
        >
          <option value="reference">Follow the reference</option>
          <option value="pixel-score">Pixel animation</option>
          <option value="illustrated">Illustrated cutaways</option>
        </select>
      </label>
      {typeof extra === 'function' ? extra(form.platform) : extra}
      <div className="form-actions">
        <button
          className="btn primary"
          disabled={busy || !form.name.trim() || !form.about.trim()}
        >
          {action}
        </button>
      </div>
    </form>
  );
}

export function AccountScreen({
  account,
  studio,
  imported,
  run,
  refresh,
  go,
  busy,
}: Common & { account?: Account; studio: Studio; imported?: Partial<Brief> }) {
  function submit(brief: Brief) {
    void run(async () => {
      const canonical = (value: string) =>
        value.replace(/^@/, '').trim().toLowerCase();
      const connected = studio.worker.publishingAccounts?.find(
        (item) =>
          item.platform === brief.platform &&
          canonical(item.handle) === canonical(brief.handle),
      );
      const { id } = await api<{ id: string }>(
        account
          ? '/api/accounts/' + encodeURIComponent(account.id)
          : '/api/accounts',
        account ? 'PATCH' : 'POST',
        connected ? { ...brief, externalId: connected.externalId } : brief,
      );
      await refresh();
      go('?view=accounts&saved=' + encodeURIComponent(id));
    });
  }
  return (
    <div className="detail narrow">
      <BriefForm
        initial={account || imported}
        submit={submit}
        action={account ? 'Save account' : 'Add account profile'}
        busy={busy}
        extra={
          <p className="subtle">
            {account?.canPublish
              ? 'Direct publishing is available for this account.'
              : 'This profile guides your agent. Direct publishing requires a connected social account.'}
          </p>
        }
      />
      {account && <AccountMemory key={account.id} accountId={account.id} />}
      {(!account || account.platform === 'instagram') && (
        <SocialConnections
          studio={studio}
          busy={busy}
          run={run}
          go={go}
          connected={account?.canPublish}
        />
      )}
    </div>
  );
}

export function NewReference({
  accounts,
  worker,
  preferred,
  run,
  refresh,
  go,
  busy,
}: Common & {
  accounts: Account[];
  worker: Studio['worker'];
  preferred: string;
}) {
  const [note, setNote] = useState(''),
    [url, setUrl] = useState(''),
    [file, setFile] = useState<File>();
  const [destination, setDestination] = useState(preferred);
  const number = agentNumber(worker);
  async function submit(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const form = new FormData();
      if (url.trim()) form.set('url', url.trim());
      if (note.trim()) form.set('note', note.trim());
      if (destination) form.set('accountId', destination);
      if (file) form.set('file', file);
      const { id } = await api<{ id: string }>('/api/references', 'POST', form);
      await refresh();
      go('?ref=' + encodeURIComponent(id));
    });
  }
  return (
    <form className="form narrow" onSubmit={submit}>
      <label className="field">
        Reference link
        <input
          pattern="https://.+"
          title="Enter a link that begins with https://"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Paste a Reel, TikTok or video URL"
        />
      </label>
      <label className="field">
        Direction
        <textarea
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What should the agent borrow or change?"
        />
      </label>
      <label className="field">
        Video attachment (up to 25 MB)
        <input
          type="file"
          accept=".mp4,.mov,.webm,.m4v,video/mp4,video/quicktime,video/webm,video/x-m4v"
          onChange={(e) => setFile(e.target.files?.[0])}
        />
      </label>
      <label className="field">
        Account
        <select
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
        >
          <option value="">Suggest an account</option>
          {accounts.map((a) => (
            <option value={a.id} key={a.id}>
              {accountName(a)} · {platforms[a.platform]}
            </option>
          ))}
        </select>
      </label>
      <div className="form-actions">
        <button
          className="btn primary"
          disabled={busy || (!note.trim() && !url.trim() && !file)}
        >
          Send reference
          <ArrowRight className="ico" />
        </button>
        {number ? (
          <a className="quiet" href={'sms:' + number}>
            Text your agent
          </a>
        ) : (
          <a
            className="quiet"
            href="?view=connections"
            target="_blank"
            rel="noopener noreferrer"
          >
            iMessage setup
          </a>
        )}
      </div>
    </form>
  );
}

function ReferenceInspection({ value }: { value: Inspection }) {
  const measured = [
    value.scope,
    value.sampleCount != null ? value.sampleCount + ' frames' : '',
    value.duration != null ? timecode(value.duration) + ' long' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const observed = (v: string) =>
    v && !/^(none|n\/a|unknown|not visible|not observed)[.!]?$/i.test(v);
  return (
    <section className="inset">
      <h3>What the agent saw</h3>
      <p className="meta">{measured}</p>
      {value.summary && <p className="prose">{value.summary}</p>}
      {value.storyPrinciple && <p className="prose">{value.storyPrinciple}</p>}
      {value.mode === 'media' &&
        (value.opening || value.pacing || value.palette || value.framing) && (
          <details>
            <summary>Visual style and storytelling</summary>
            {value.opening && (
              <p>
                <strong>Opening</strong> · {value.opening}
              </p>
            )}
            {value.pacing && (
              <p>
                <strong>Pacing</strong> · {value.pacing}
              </p>
            )}
            {value.framing && (
              <p>
                <strong>Framing</strong> · {value.framing}
              </p>
            )}
            {value.palette && (
              <p>
                <strong>Palette</strong> · {value.palette}
              </p>
            )}
          </details>
        )}
      {value.mode === 'media' && (
        <p className="subtle">
          {value.audioStatus} {value.audioDescription}
        </p>
      )}
      {value.audioMeasuredThrough != null && (
        <p className="meta">
          Audio measured through {timecode(value.audioMeasuredThrough)}
        </p>
      )}
      {Boolean(value.audioEvents?.length) && (
        <details>
          <summary>Measured audio events</summary>
          <ul>
            {value.audioEvents?.map((event, i) => (
              <li key={i}>
                {timecode(event.start)} · {event.label}
              </li>
            ))}
          </ul>
        </details>
      )}
      {value.beats.length > 0 && (
        <details>
          <summary>Shot timeline · {value.beats.length} observations</summary>
          {value.timingPrecision && (
            <p className="subtle">{value.timingPrecision}</p>
          )}
          <ol>
            {value.beats.map((beat, i) => (
              <li key={i}>
                <p>
                  <strong>
                    {timecode(beat.start)}
                    {beat.end != null && beat.end > beat.start
                      ? '–' + timecode(beat.end)
                      : ''}
                  </strong>
                  {beat.role ? ' · ' + beat.role : ''}
                </p>
                {beat.visual && <p>{beat.visual}</p>}
                {observed(beat.overlay) && (
                  <p className="subtle">On screen · {beat.overlay}</p>
                )}
                {observed(beat.motion) && (
                  <p className="subtle">Motion · {beat.motion}</p>
                )}
                {observed(beat.transition) && (
                  <p className="subtle">Transition · {beat.transition}</p>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

function ReferenceDraftForm({ item, accounts, busy, run, refresh, go }: Common & { item: Source; accounts: Account[] }) {
  const [accountId, setAccountId] = useState('');
  const [direction, setDirection] = useState('');
  const [treatment, setTreatment] = useState('');
  const requestId = useRef('');
  const account = accounts.find((a) => a.id === accountId);
  const createDraft = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      requestId.current ||= crypto.randomUUID();
      const result = await api<{ id: string }>('/api/references/' + encodeURIComponent(item.id) + '/draft', 'POST', {
        requestId: requestId.current, accountId, direction, treatment,
      });
      await refresh();
      go('?draft=' + encodeURIComponent(result.id));
    });
  };
  return (
    <details className="inset">
      <summary>Create another draft</summary>
      <label className="field">
        Account for this draft
        <select value={accountId} disabled={busy} onChange={(event) => {
          setAccountId(event.target.value); setTreatment(''); requestId.current = '';
        }}>
          <option value="">Select account</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{accountName(a)}</option>)}
          <option value="new">Create account profile…</option>
        </select>
      </label>
      {accountId === 'new' && <BriefForm busy={busy} action="Create profile" submit={(brief) => void run(async () => {
        const created = await api<{ id: string }>('/api/accounts', 'POST', brief);
        await refresh();
        setAccountId(created.id);
      })} />}
      {account && (
        <form className="form" onSubmit={createDraft}>
          {isTrainingAccount(account) && <label className="field">
            Visual treatment
            <select value={treatment} disabled={busy} onChange={(event) => {setTreatment(event.target.value); requestId.current = '';}}>
              <option value="">Let the agent choose</option>
              <option value="model-training">Model training</option>
            </select>
          </label>}
          <label className="field">
            What should this draft show?
            <textarea rows={3} required={!treatment} maxLength={1200} value={direction} onChange={(event) => {
              setDirection(event.target.value); requestId.current = '';
            }} />
          </label>
          <div><button className="btn" disabled={busy || (!treatment && !direction.trim())}>Create draft</button></div>
        </form>
      )}
    </details>
  );
}

export function ReferenceDetail({
  item,
  studio,
  busy,
  run,
  refresh,
  go,
}: Common & { item: Source; studio: Studio }) {
  const [override, setOverride] = useState(''),
    [newProfile, setNewProfile] = useState(false);
  const [note, setNote] = useState(item.note || ''),
    [file, setFile] = useState<File>();
  const account = studio.accounts.find((a) => a.id === item.accountId);
  const recommendation = item.suggestion;
  const recommendedAccount = studio.accounts.find(
    (a) => a.id === recommendation?.accountId,
  );
  const proposed =
    recommendation && !recommendedAccount
      ? {
          ...recommendation,
          handle:
            recommendation.handle?.trim().replace(/^@/, '') ||
            recommendation.name
              .normalize('NFKD')
              .toLowerCase()
              .replace(/[^a-z0-9_.]/g, '')
              .slice(0, 30) ||
            'newseries',
        }
      : undefined;
  const url = safeUrl(item.url);
  const related = studio.drafts.filter((d) => d.refId === item.id);
  const assign = (value: { accountId: string } | { newAccount: Brief }) =>
    void run(async () => {
      await api(
        '/api/references/' + encodeURIComponent(item.id) + '/assign',
        'POST',
        value,
      );
      setNewProfile(false);
      await refresh();
    });
  const upload = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const form = new FormData();
      form.set('note', note);
      if (file) form.set('file', file);
      await api(
        '/api/references/' + encodeURIComponent(item.id),
        'PATCH',
        form,
      );
      await refresh();
      setFile(undefined);
    });
  };
  return (
    <div className="detail narrow">
      <div className="detail-head">
        <h2>{sourceTitle(item)}</h2>
        <p className="meta">
          {item.source === 'imessage' ? 'iMessage' : 'Web app'} ·{' '}
          {shortDate(item.createdAt)} · {sourceStatus[item.status]}
        </p>
      </div>
      {!!item.followups?.length && (
        <section className="review-note">
          <h3>Follow-up directions</h3>
          {item.followups.map((followup) => (
            <p key={followup.id}>{followup.note}</p>
          ))}
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api(
                  '/api/references/' + encodeURIComponent(item.id) + '/combine',
                  'POST',
                  {
                    followups: item.followups?.map((f) => f.id),
                  },
                );
                await refresh();
              })
            }
          >
            Combine with this Reel
          </button>
        </section>
      )}
      {item.note && sourceTitle(item) !== item.note && (
        <p className="prose">{item.note}</p>
      )}
      {url && (
        <a
          className="link"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {url}
        </a>
      )}
      {item.attachmentId && (
        <a
          className="link"
          href={'/api/media/' + encodeURIComponent(item.attachmentId)}
          target="_blank"
          rel="noopener noreferrer"
        >
          View attachment
        </a>
      )}
      {item.inspection && <ReferenceInspection value={item.inspection} />}
      {item.message && <p className="notice">{item.message}</p>}
      {item.status === 'received' && !studio.worker.online && (
        <p className="subtle">Waiting for the agent to connect.</p>
      )}
      {['needs_review', 'needs_source'].includes(item.status) &&
        (item.url || item.attachmentId) && (
          <div>
            <button
              className="quiet"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api(
                    '/api/references/' +
                      encodeURIComponent(item.id) +
                      '/inspect',
                    'POST',
                    {},
                  );
                  await refresh();
                })
              }
            >
              Inspect again
            </button>
          </div>
        )}
      {item.status === 'needs_source' && (
        <form className="inset" onSubmit={upload}>
          <h3>Add source material</h3>
          <label className="field">
            Direction
            <textarea value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <label className="field">
            Upload a video
            <input
              type="file"
              accept=".mp4,.mov,.webm,.m4v,video/mp4,video/quicktime,video/webm,video/x-m4v"
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </label>
          <div className="form-actions">
            <button
              className="btn"
              disabled={busy || (!file && (!note.trim() || item.note === note))}
            >
              Update reference
            </button>
          </div>
        </form>
      )}
      {item.status === 'needs_review' && (
        <section className="inset">
          <h3>
            {recommendedAccount
              ? 'Suggested account'
              : 'Suggested account profile'}
          </h3>
          {recommendation && (
            <>
              <strong>
                {recommendedAccount
                  ? accountName(recommendedAccount)
                  : recommendation.name}
              </strong>
              {proposed && (
                <p className="meta">Suggested handle · @{proposed.handle}</p>
              )}
              <p className="subtle">{recommendation.reason}</p>
            </>
          )}
          {recommendedAccount && (
            <div>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => assign({ accountId: recommendedAccount.id })}
              >
                Use this account
              </button>
            </div>
          )}
          {!recommendedAccount && !newProfile && (
            <div>
              <button className="btn" onClick={() => setNewProfile(true)}>
                {recommendation
                  ? 'Review new profile'
                  : 'Create account profile'}
              </button>
            </div>
          )}
          {newProfile && (
            <BriefForm
              initial={proposed}
              suggested={Boolean(proposed)}
              busy={busy}
              action="Create profile and assign"
              submit={(brief) => assign({ newAccount: brief })}
              extra={(platform) => <CreateSocialAccount platform={platform} />}
            />
          )}
        </section>
      )}
      {!item.accountId &&
        item.status === 'needs_review' &&
        studio.accounts.length > 0 && (
          <div className="form">
            <label className="field">
              Choose an account
              <select
                value={override}
                onChange={(e) => setOverride(e.target.value)}
              >
                <option value="">Select account</option>
                {studio.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountName(a)} · {platforms[a.platform]}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <button
                className="btn"
                disabled={!override || busy}
                onClick={() => assign({ accountId: override })}
              >
                Assign account
              </button>
            </div>
          </div>
        )}
      {item.accountId && (
        <div className="detail-head">
          <p className="meta">Assigned to {accountLabel(account)}</p>
          {account && !account.canPublish && (
            <div>
              <button
                className="quiet"
                onClick={() => go('?account=' + encodeURIComponent(account.id))}
              >
                Open account profile
              </button>
            </div>
          )}
        </div>
      )}
      {item.status === 'assigned' && <ReferenceDraftForm key={item.id} item={item} accounts={studio.accounts} busy={busy} run={run} refresh={refresh} go={go} />}
      {related.length > 0 && (
        <div className="inset">
          <h3>Drafts</h3>
          {related.map((d) => (
            <button
              className="quiet"
              key={d.id}
              onClick={() => go('?draft=' + encodeURIComponent(d.id))}
            >
              {d.title || 'Open draft'}
              {d.soundtrackLabel && ' · ' + d.soundtrackLabel}
              <ArrowRight className="ico" />
            </button>
          ))}
        </div>
      )}
      {!studio.accounts.length &&
        !newProfile &&
        item.status !== 'needs_review' && (
          <div>
            <button className="btn" onClick={() => go('?new=account')}>
              <Plus className="ico" />
              Add account profile
            </button>
          </div>
        )}
    </div>
  );
}
