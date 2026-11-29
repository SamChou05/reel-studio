'use client';
import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Film, Download, Share2 } from 'lucide-react';
import {
  type Draft,
  type Account,
  type Studio,
  api,
  seconds,
  timecode,
  draftStatus,
  safeUrl,
  accountLabel,
} from './studio-model';
import type { RunAction } from './forms';
import { trainingSoundtracks } from '../../runner/media/training-soundtracks.mjs';

const initialEdits = (d: Draft) => ({
  title: d.title || '',
  caption: d.caption || '',
  trimStart: String(d.trimStart || 0),
  trimEnd: String(d.trimEnd || 0),
});
export function DraftEditor({
  draft,
  account,
  worker,
  busy,
  run,
  refresh,
  go,
}: {
  draft: Draft;
  account?: Account;
  worker: Studio['worker'];
  busy: boolean;
  run: RunAction;
  refresh: () => Promise<void>;
  go: (query: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [form, setForm] = useState(() => initialEdits(draft));
  const [baseline, setBaseline] = useState(() => initialEdits(draft));
  const [revision, setRevision] = useState(draft.revision);
  const [confirm, setConfirm] = useState<{
      revision: number;
      targetHandle: string;
      targetId?: string;
    } | null>(null),
    [feedback, setFeedback] = useState('');
  const targetHandle = account?.handle.replace(/^@/, '').toLowerCase() || '';
  const targetId =
    account?.externalId ||
    worker.publishingAccounts?.find(
      (item) =>
        item.platform === account?.platform &&
        item.handle.replace(/^@/, '').toLowerCase() === targetHandle,
    )?.externalId;
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);
  const current = draft.revision === revision;
  const edits = (key: keyof typeof form, value: string) => {
    setForm((s) => ({ ...s, [key]: value }));
    setConfirm(null);
    setFeedback('');
  };
  const duration = Number(draft.sourceDuration) || 0;
  const head = Number(form.trimStart),
    tail = Number(form.trimEnd);
  const issues =
    head < 0 || tail < 0 || !Number.isFinite(head + tail)
      ? 'Trim values must be positive or zero.'
      : duration && head + tail > duration - 1
        ? 'Leave at least one second of video after trimming.'
        : '';
  const editable = draft.canEdit ?? draft.status === 'ready';
  const playable = !!draft.mediaId;
  const approvedRender =
    playable &&
    (draft.status === 'ready' ||
      (draft.status === 'publish_failed' && draft.canRetryPublish === true));
  const publishIssue =
    approvedRender && account?.platform === 'instagram' ? draft.instagramPublishIssue : '';
  const mediaUrl = draft.mediaId
    ? '/api/media/' + encodeURIComponent(draft.mediaId)
    : '';
  const postUrl = safeUrl(draft.postUrl);
  function resetToServer() {
    const next = initialEdits(draft);
    setForm(next);
    setBaseline(next);
    setRevision(draft.revision);
    setConfirm(null);
  }
  // A worker may update a render while someone types. Edited fields keep their snapshot until saved or reloaded.
  if (!current && !dirty) resetToServer();
  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api('/api/drafts/' + encodeURIComponent(draft.id), 'PATCH', {
        title: form.title.trim(),
        caption: form.caption,
        trimStart: head,
        trimEnd: tail,
        revision,
      });
      setBaseline(form);
      await refresh();
      setFeedback('Changes saved.');
    });
  };
  const [creativeNote, setCreativeNote] = useState('');
  const [treatment, setTreatment] = useState('');
  const [soundtrack, setSoundtrack] = useState('');
  const cutRequest = useRef('');
  const newCut = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      cutRequest.current ||= crypto.randomUUID();
      const result = await api<{ id: string }>(
        '/api/drafts/' + encodeURIComponent(draft.id) + '/cut',
        'POST',
        {
          revision: draft.revision,
          requestId: cutRequest.current,
          ...(soundtrack ? { soundtrack } : { direction: creativeNote, ...(treatment ? { treatment } : {}) }),
        },
      );
      await refresh();
      go('?draft=' + encodeURIComponent(result.id));
    });
  };
  const retry = () =>
    void run(async () => {
      await api(
        '/api/drafts/' + encodeURIComponent(draft.id) + '/retry',
        'POST',
        { revision: draft.revision },
      );
      await refresh();
    });
  const publish = () =>
    void run(async () => {
      if (!confirm || publishIssue) return;
      await api(
        '/api/drafts/' + encodeURIComponent(draft.id) + '/publish',
        'POST',
        confirm,
      );
      setConfirm(null);
      setFeedback('Publishing requested.');
      await refresh();
    });
  const share = () =>
    void run(async () => {
      const response = await fetch(mediaUrl, { credentials: 'same-origin' });
      if (!response.ok)
        throw new Error('Could not load the rendered file for sharing.');
      const file = new File(
        [await response.blob()],
        (draft.title || 'draft') + '.mp4',
        { type: 'video/mp4' },
      );
      const payload = {
        files: [file],
        title: draft.title,
        text: draft.caption,
      };
      if (!navigator.canShare?.({ files: [file] })) {
        setFeedback(
          'File sharing is unavailable in this browser. Download the MP4 to share it.',
        );
        return;
      }
      try {
        await navigator.share(payload);
        setFeedback('Shared with your device.');
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError'))
          throw error;
      }
    });
  return (
    <div className="editor">
      <div className="preview">
        <div className="preview-box">
          {playable ? (
            <video
              ref={videoRef}
              key={mediaUrl}
              controls
              playsInline
              preload="metadata"
              src={mediaUrl}
              aria-label={'Preview of ' + draft.title}
            />
          ) : (
            <div className="preview-empty">
              <Film className="ico" />
              <span>
                {draft.status === 'failed'
                  ? 'Preview unavailable'
                  : 'Awaiting first render'}
              </span>
            </div>
          )}
        </div>
      </div>
      <div className="edit-fields">
        <div className="detail-head">
          <h2>{draft.title || 'Untitled draft'}</h2>
          {draft.soundtrackFallback && <p className="subtle">This runner used the original score because the recorded track was unavailable.</p>}
          <p className="meta">
            {accountLabel(account)} · {draftStatus[draft.status]}
            {draft.duration ? ' · ' + seconds(draft.duration) : ''}
            {draft.soundtrackLabel ? ' · ' + draft.soundtrackLabel : ''}
          </p>
        </div>
        {playable &&
          draft.status === 'ready' &&
          Boolean(draft.soundMarks?.length) && (
            <details className="inset">
              <summary>Sound and motion</summary>
              <ul>
                {draft.soundMarks?.map(({ at, label }, index) => (
                  <li key={index}>
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => {
                        const video = videoRef.current;
                        if (video) {
                          video.currentTime = Math.max(0, at - 0.45);
                          void video.play().catch(() => {});
                        }
                      }}
                    >
                      {timecode(at)} · {label}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        {draft.preferencesUsed?.length ? (
          <details className="inset">
            <summary>Account preferences for this cut</summary>
            <ul>
              {draft.preferencesUsed.map((entry) => (
                <li key={entry.dimension + entry.preference}>{entry.preference}</li>
              ))}
            </ul>
          </details>
        ) : null}
        {draft.formatMapping?.mappedBeats.length ? (
          <details className="inset">
            <summary>How this draft uses the reference</summary>
            {draft.summary && <p className="prose">{draft.summary}</p>}
            {draft.formatMapping.storyPrinciple && (
              <p className="prose">{draft.formatMapping.storyPrinciple}</p>
            )}
            <ol>
              {draft.formatMapping.mappedBeats.map((beat, i) => (
                <li key={i}>
                  <p className="meta">
                    Source {timecode(beat.sourceStart)}–
                    {timecode(beat.sourceEnd)}
                    {beat.role ? ' · ' + beat.role : ''}
                  </p>
                  <p>{beat.adaptation}</p>
                </li>
              ))}
            </ol>
          </details>
        ) : null}
        {draft.message && <p className="notice">{draft.message}</p>}
        {(draft.status === 'queued' || draft.status === 'rendering') && (
          <p className="subtle">
            {draft.status === 'rendering'
              ? 'Your agent is rendering this cut.'
              : worker.online
                ? 'Waiting for the agent to render this cut.'
                : 'Render queued. Connect your agent to continue.'}
          </p>
        )}
        {draft.status === 'failed' && (
          <div>
            <button
              type="button"
              className="btn"
              onClick={retry}
              disabled={busy}
            >
              Retry render
            </button>
          </div>
        )}
        {editable && (
          <form className="form" onSubmit={save}>
            <label className="field">
              Opening title
              <input
                value={form.title}
                required
                maxLength={120}
                onChange={(e) => edits('title', e.target.value)}
              />
            </label>
            <div className="pair">
              <label className="field">
                Trim from start (s)
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  max={duration || undefined}
                  value={form.trimStart}
                  onChange={(e) => edits('trimStart', e.target.value)}
                />
              </label>
              <label className="field">
                Trim from end (s)
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  max={duration || undefined}
                  value={form.trimEnd}
                  onChange={(e) => edits('trimEnd', e.target.value)}
                />
              </label>
            </div>
            {duration > 0 && (
              <p className="subtle">
                Source {seconds(duration)} · After trimming{' '}
                {seconds(Math.max(0, duration - head - tail))}
              </p>
            )}
            <label className="field">
              Post caption
              <textarea
                rows={3}
                maxLength={2200}
                value={form.caption}
                onChange={(e) => edits('caption', e.target.value)}
              />
            </label>
            {issues && (
              <p role="alert" className="subtle">
                {issues}
              </p>
            )}
            {!current && dirty && (
              <p role="alert" className="subtle">
                This draft changed in another session.{' '}
                <button className="quiet" type="button" onClick={resetToServer}>
                  Reload saved version
                </button>
              </p>
            )}
            <div className="form-actions">
              <button
                className="btn"
                disabled={!dirty || !current || busy || !!issues}
              >
                Save edits
              </button>
            </div>
          </form>
        )}
        {playable && (approvedRender || draft.status === 'published') && (
          <details className="inset">
            <summary>Make another cut</summary>
            <form className="form" onSubmit={newCut}>
              {draft.trainingSoundtrack && <label className="field">
                Soundtrack
                <select value={soundtrack} disabled={busy} onChange={(event) => {
                  setSoundtrack(event.target.value); cutRequest.current = '';
                }}>
                  <option value="">Follow creative direction</option>
                  {Object.entries(trainingSoundtracks).map(([key, track]) => (
                    <option key={key} value={key}>{track.label}{key === draft.trainingSoundtrack ? ' (current)' : ''}</option>
                  ))}
                </select>
              </label>}
              {soundtrack && <p className="subtle">Compare this soundtrack on the saved video, with the same picture, title and trims.</p>}
              {!soundtrack && <label className="field">
                What should change?
                <textarea
                  rows={3}
                  maxLength={1200}
                  required={!treatment}
                  value={creativeNote}
                  placeholder="Bring the camera inside the chip and build to a stronger ending."
                  onChange={(e) => {
                    setCreativeNote(e.target.value);
                    cutRequest.current = '';
                  }}
                />
              </label>}
              {!soundtrack && (draft.supportsGpuTreatment || draft.supportsTrainingTreatment) && (
                <label className="field">
                  Visual treatment
                  <select value={treatment} disabled={busy} onChange={(e) => {
                    setTreatment(e.target.value);
                    cutRequest.current = '';
                  }}>
                    <option value="">Let the agent choose</option>
                    {draft.supportsTrainingTreatment && <option value="model-training">Model training</option>}
                    {draft.supportsGpuTreatment && <>
                      <option value="machine-cutaway">Physical machine cutaway</option>
                      <option value="gpu-cooling">GPU cooling cutaway</option>
                      <option value="diagram">Diagram</option>
                    </>}
                  </select>
                </label>
              )}
              <div>
                <button
                  className="btn"
                  disabled={busy || dirty || (!soundtrack && !creativeNote.trim() && !treatment)}
                >
                  {soundtrack ? 'Create soundtrack comparison' : 'Create new cut'}
                </button>
              </div>
            </form>
          </details>
        )}
        {draft.parentId && (
          <button
            className="quiet"
            onClick={() => go('?draft=' + encodeURIComponent(draft.parentId!))}
          >
            Open previous cut
          </button>
        )}
        {draft.status === 'published' && (
          <div className="review-note">
            <strong>Published to {accountLabel(account)}</strong>
            {postUrl && (
              <a
                className="link"
                href={postUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                View post
              </a>
            )}
          </div>
        )}
        {draft.status === 'publishing' && (
          <p className="subtle">
            Waiting for the platform to confirm publication.
          </p>
        )}
        {publishIssue && (
          <p className="subtle" role="status">{publishIssue}</p>
        )}
        {approvedRender && account?.canPublish && !confirm && (
          <div>
            <button
              type="button"
              className="btn primary"
              disabled={busy || dirty || !current || Boolean(publishIssue)}
              onClick={() =>
                setConfirm({ revision: draft.revision, targetHandle, targetId })
              }
            >
              Review post <ArrowRight className="ico" />
            </button>
          </div>
        )}
        {confirm && (
          <div className="inset">
            <h3>Publish this cut?</h3>
            <p>@{confirm.targetHandle} · Instagram</p>
            {draft.caption && <p className="subtle prose">{draft.caption}</p>}
            <div className="form-actions">
              <button
                className="btn primary"
                onClick={publish}
                disabled={
                  busy ||
                  dirty ||
                  !approvedRender ||
                  Boolean(publishIssue) ||
                  !account?.canPublish ||
                  confirm.revision !== draft.revision ||
                  confirm.targetHandle !== targetHandle ||
                  confirm.targetId !== targetId
                }
              >
                Post now
              </button>
              <button className="btn" onClick={() => setConfirm(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {playable && (
          <div className="review-note">
            {!account?.canPublish && (
              <p className="subtle">
                {account?.platform === 'instagram' ? (
                  <>
                    <a
                      className="link"
                      href="?view=accounts"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Connect Instagram
                    </a>{' '}
                    to publish this draft from the studio.
                  </>
                ) : (
                  'Download the video to post it to your account.'
                )}
              </p>
            )}
            {dirty && (
              <p className="subtle">
                The download contains the last rendered version.
              </p>
            )}
            <div className="form-actions">
              <a
                className="btn"
                download={(draft.title || 'video') + '.mp4'}
                href={mediaUrl}
              >
                <Download className="ico" />
                Download MP4
              </a>
              {typeof navigator !== 'undefined' &&
                typeof navigator.share === 'function' && (
                  <button
                    type="button"
                    className="btn"
                    onClick={share}
                    disabled={busy}
                  >
                    <Share2 className="ico" />
                    Share file
                  </button>
                )}
            </div>
          </div>
        )}
        {feedback && (
          <p role="status" className="subtle">
            {feedback}
          </p>
        )}
        {draft.refId && (
          <div>
            <button
              className="quiet"
              onClick={() => go('?ref=' + encodeURIComponent(draft.refId))}
            >
              View reference
              <ArrowRight className="ico" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
