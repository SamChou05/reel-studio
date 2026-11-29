'use client';

import { useEffect, useState } from 'react';
import { api, StudioError } from './studio-model';

const dimensions = {
  visual: 'Visuals',
  sound: 'Sound',
  pacing: 'Pacing',
  storytelling: 'Storytelling',
  copy: 'Copy',
};

type Dimension = keyof typeof dimensions;
type Entry = {
  id: string;
  dimension: Dimension;
  slot: string;
  preference: string;
  status: 'active' | 'observed';
  evidenceCount: number;
  sourceDraftIds: string[];
  source: string;
};
type Memory = { accountId: string; revision: number; entries: Entry[] };
type Input = { id?: string; dimension: Dimension; preference: string };
type Action = 'add' | 'edit' | 'remove' | 'confirm';

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Couldn’t load account memory.';
}

function MemoryEntries({ accountId }: { accountId: string }) {
  const path = '/api/accounts/' + encodeURIComponent(accountId) + '/memory';
  const [memory, setMemory] = useState<Memory | null>(null);
  const [input, setInput] = useState<Input | null>(null);
  const [forgetId, setForgetId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needsRefresh, setNeedsRefresh] = useState(false);

  useEffect(() => {
    let current = true;
    api<Memory>(path).then(
      (value) => {
        if (current) setMemory(value);
      },
      (reason) => {
        if (current) {
          setError(errorMessage(reason));
          setNeedsRefresh(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [path]);

  async function refresh() {
    setBusy(true);
    try {
      setMemory(await api<Memory>(path));
      setError('');
      setNeedsRefresh(false);
    } catch (reason) {
      setError(errorMessage(reason));
      setNeedsRefresh(true);
    } finally {
      setBusy(false);
    }
  }

  async function change(action: Action, values: Partial<Input>) {
    if (!memory || busy || needsRefresh) return;
    setBusy(true);
    setError('');
    try {
      const saved = await api<Memory>(path, 'PATCH', {
        revision: memory.revision,
        action,
        ...values,
      });
      setMemory(saved);
      setInput(null);
      setForgetId('');
    } catch (reason) {
      if (reason instanceof StudioError && reason.status === 409) {
        try {
          setMemory(await api<Memory>(path));
          setError(
            'Account memory changed. Review the latest preferences and try again.',
          );
        } catch {
          setNeedsRefresh(true);
          setError(
            'Account memory changed. Refresh to see the latest preferences.',
          );
        }
      } else setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const editing = input?.id && memory?.entries.some((e) => e.id === input.id);
  const unavailable = Boolean(input?.id && !editing);
  const forgetting = memory?.entries.find((entry) => entry.id === forgetId);
  const disabled = busy || needsRefresh;

  return (
    <div className="form">
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {needsRefresh && (
        <div>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={refresh}
          >
            Refresh memory
          </button>
        </div>
      )}
      {!memory && !error && (
        <p className="subtle" role="status">
          Loading preferences…
        </p>
      )}
      {memory && (
        <>
          {memory.entries.length === 0 && (
            <p className="subtle">No preferences saved for this account.</p>
          )}
          {memory.entries.map((entry) => (
            <article key={entry.id} className="detail-head">
              <p className="meta">
                {dimensions[entry.dimension]} ·{' '}
                {entry.status === 'active' ? 'Active' : 'Observed'}
                {entry.evidenceCount > 0 &&
                  ' · ' +
                    entry.evidenceCount +
                    (entry.evidenceCount === 1 ? ' draft' : ' drafts')}
              </p>
              <p className="prose">{entry.preference}</p>
              {entry.sourceDraftIds.length > 0 && (
                <div className="form-actions">
                  {entry.sourceDraftIds.map((id, i, ids) => (
                    <a
                      key={id}
                      href={'?draft=' + encodeURIComponent(id)}
                      className="link"
                    >
                      {ids.length === 1
                        ? 'Source draft'
                        : 'Source draft ' + (i + 1)}
                    </a>
                  ))}
                </div>
              )}
              {!input &&
                (!forgetting || forgetting.id === entry.id) &&
                (forgetId === entry.id ? (
                  <div className="form-actions">
                    <span>Forget this preference?</span>
                    <button
                      type="button"
                      className="btn"
                      disabled={disabled}
                      onClick={() => change('remove', { id: entry.id })}
                    >
                      Forget
                    </button>
                    <button
                      type="button"
                      className="quiet"
                      disabled={busy}
                      onClick={() => setForgetId('')}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="form-actions">
                    {entry.status === 'observed' && (
                      <button
                        type="button"
                        className="btn"
                        disabled={disabled}
                        onClick={() => change('confirm', { id: entry.id })}
                      >
                        Confirm
                      </button>
                    )}
                    <button
                      type="button"
                      className="quiet"
                      disabled={disabled}
                      onClick={() =>
                        setInput({
                          id: entry.id,
                          dimension: entry.dimension,
                          preference: entry.preference,
                        })
                      }
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="quiet"
                      disabled={disabled}
                      onClick={() => setForgetId(entry.id)}
                    >
                      Forget
                    </button>
                  </div>
                ))}
            </article>
          ))}
          {input ? (
            <form
              className="form"
              onSubmit={(event) => {
                event.preventDefault();
                void change(editing ? 'edit' : 'add', {
                  ...(editing
                    ? { id: input.id }
                    : { dimension: input.dimension }),
                  preference: input.preference.trim(),
                });
              }}
            >
              {unavailable && (
                <p className="subtle">
                  This preference was removed. You can save your wording as a
                  new preference.
                </p>
              )}
              {!editing && (
                <label className="field">
                  Area
                  <select
                    disabled={busy}
                    value={input.dimension}
                    onChange={(event) =>
                      setInput({
                        ...input,
                        dimension: event.target.value as Dimension,
                      })
                    }
                  >
                    {Object.entries(dimensions).map(([key, label]) => (
                      <option value={key} key={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="field">
                Preference
                <textarea
                  rows={2}
                  required
                  minLength={3}
                  maxLength={180}
                  disabled={busy}
                  value={input.preference}
                  onChange={(event) =>
                    setInput({ ...input, preference: event.target.value })
                  }
                />
              </label>
              <div className="form-actions">
                <button
                  className="btn primary"
                  disabled={disabled || input.preference.trim().length < 3}
                >
                  {busy
                    ? 'Saving…'
                    : unavailable
                      ? 'Save as new preference'
                      : 'Save preference'}
                </button>
                <button
                  type="button"
                  className="quiet"
                  disabled={busy}
                  onClick={() => setInput(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : !forgetting ? (
            <div>
              <button
                type="button"
                className="btn"
                disabled={disabled}
                onClick={() => {
                  setForgetId('');
                  setInput({ dimension: 'visual', preference: '' });
                }}
              >
                Add preference
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function AccountPanel({ accountId }: { accountId: string }) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      className="inset"
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>Account memory</summary>
      {opened && <MemoryEntries accountId={accountId} />}
    </details>
  );
}

export default function AccountMemory({ accountId }: { accountId: string }) {
  return <AccountPanel key={accountId} accountId={accountId} />;
}
