import { clock, changed, commit, digest, get, make, need, requireThat, text, uid } from './store.mjs';

const dimensions = ['visual', 'sound', 'pacing', 'storytelling', 'copy'];
const topics = {
  visual: ['style', 'palette', 'framing', 'motion'],
  sound: ['music', 'voice', 'effects', 'sync'],
  pacing: ['speed', 'intro', 'outro'],
  storytelling: ['hook', 'structure', 'payoff'],
  copy: ['title', 'caption', 'overlay', 'hashtags'],
};
const kindSet = new Set(['creation', 'feedback', 'edit']);
const slug = (value) =>
  String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
const compact = (v, max) => text(v, max).replace(/\s+/g, ' ').trim();
const knownSlot = (slot) =>
  typeof slot === 'string' &&
  Object.entries(topics).some(([dimension, keys]) => keys.some((key) => slot === dimension + '.' + key));
const stateId = (id) => 'memory_' + id;
const entriesOf = (state) => state?.data?.entries || [];
const accountIntent =
  /\b(?:always|never|by default|as (?:our|my|the) default|our default|my default|for (?:all|every|future|upcoming) (?:of )?(?:our |my |the )?(?:videos?|drafts?|reels?|posts?|cuts?)|from now on|going forward|in future|every (?:video|draft|reel|post|cut)|for this (?:account|profile|channel)|this account(?:’s|'s)? (?:style|sound|look|default)|for (?:my|our) (?:account|profile|channel)|make (?:it|this|that) (?:my|our|the) default|remember|I (?:generally |usually )?(?:prefer|dislike)|we (?:generally |usually )?prefer|(?:my|our) preference)\b/i;
const limitedIntent =
  /\b(?:this (?:one|cut|video|draft|time) only|just (?:for )?this (?:one|cut|video|draft|time)|only (?:for|in) this (?:one|cut|video|draft)|as (?:a|an) (?:test|experiment))\b/i;

function project(entry) {
  const {
    id,
    dimension,
    slot,
    preference,
    valueKey,
    status,
    evidenceCount,
    sourceDraftIds,
    firstSeenAt,
    lastSeenAt,
    source,
    evidence,
    previousPreference,
  } = entry;
  return {
    id,
    dimension,
    slot,
    preference,
    valueKey,
    status,
    evidenceCount,
    sourceDraftIds,
    firstSeenAt,
    lastSeenAt,
    source,
    evidence,
    ...(previousPreference ? { previousPreference } : {}),
  };
}

function view(accountId, state) {
  const entries = entriesOf(state).filter((e) => e.status === 'active' || e.status === 'observed');
  entries.sort(
    (a, b) => (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1) || b.lastSeenAt - a.lastSeenAt,
  );
  return { accountId, revision: state?.version || 0, entries: entries.map(project) };
}
export async function accountMemory(accountId) {
  await need(accountId, 'account');
  return view(accountId, await get(stateId(accountId), 'account_memory'));
}
export async function planningMemory(accountId) {
  if (!accountId) return [];
  const state = await get(stateId(accountId), 'account_memory');
  if (state?.data.accountId !== accountId) return [];
  return entriesOf(state)
    .filter((e) => e.status === 'active')
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
    .slice(0, 35)
    .map(({ dimension, slot, preference, valueKey, evidenceCount }) => ({
      dimension,
      slot,
      preference,
      valueKey,
      evidenceCount,
    }));
}

function editSignals(before = {}, after = {}) {
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return [];
  const result = [];
  function add(slot, valueKey, preference, detail) {
    result.push({ slot, valueKey, preference, detail, scope: 'draft' });
  }
  const words = (t) => (typeof t === 'string' ? t.trim().split(/\s+/u).filter(Boolean).length : 0);
  for (const field of ['title', 'caption']) {
    const a = words(before[field]),
      b = words(after[field]);
    if (!a || !b || before[field] === after[field]) continue;
    const minimum = field === 'title' ? 3 : 6;
    const label = field === 'title' ? 'opening titles' : 'post captions';
    if (a - b >= minimum && b <= a * 0.72)
      add(
        'copy.' + field,
        'concise',
        'Keep ' + label + ' concise.',
        'Shortened ' + field + ' from ' + a + ' to ' + b + ' words.',
      );
    if (b - a >= minimum && b >= a * 1.5)
      add(
        'copy.' + field,
        'expanded',
        'Give ' + label + ' more room for context.',
        'Expanded ' + field + ' from ' + a + ' to ' + b + ' words.',
      );
  }
  if (typeof before.caption === 'string' && typeof after.caption === 'string') {
    const tags = (s) => (s.match(/(?:^|\s)#[\p{L}\p{N}_]+/gu) || []).length;
    const a = tags(before.caption),
      b = tags(after.caption);
    if (a >= 2 && b === 0)
      add('copy.hashtags', 'omit', 'Leave hashtags out of post captions.', 'Removed all ' + a + ' hashtags.');
    if (a === 0 && b >= 2)
      add(
        'copy.hashtags',
        'include',
        'Include relevant hashtags in post captions.',
        'Added ' + b + ' hashtags.',
      );
  }
  for (const [field, slot, part] of [
    ['trimStart', 'pacing.intro', 'opening'],
    ['trimEnd', 'pacing.outro', 'ending'],
  ]) {
    if (!(field in before) || !(field in after)) continue;
    const a = before[field],
      b = after[field];
    if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a + b) || a < 0 || b < 0) continue;
    if (b - a >= 0.5)
      add(
        slot,
        'tighter',
        'Keep the ' + part + ' tight.',
        'Removed ' + Number((b - a).toFixed(1)) + ' seconds from the ' + part + '.',
      );
    if (a - b >= 0.5)
      add(
        slot,
        'more-room',
        'Give the ' + part + ' more time.',
        'Restored ' + Number((a - b).toFixed(1)) + ' seconds to the ' + part + '.',
      );
  }
  return result;
}

function feedbackSignals(event) {
  const note = compact(event.feedback, 1800);
  if (!note || !Array.isArray(event.suggestions)) return [];
  const normalized = note.toLowerCase();
  const signals = [];
  for (const item of event.suggestions.slice(0, 8)) {
    const slot = item?.slot,
      preference = compact(item?.preference, 180),
      quote = compact(item?.quote, 220);
    if (
      !knownSlot(slot) ||
      preference.length < 4 ||
      quote.length < 4 ||
      !normalized.includes(quote.toLowerCase()) ||
      signals.some((x) => x.slot === slot)
    )
      continue;
    const valueKey = slug(item.valueKey || preference);
    if (!valueKey) continue;
    // Require account scope to be present in the owner's words, not just in the model’s label.
    const localScope = accountIntent.test(quote) || (note.length <= 350 && accountIntent.test(note));
    const permanent = item.scope === 'account' && localScope && !limitedIntent.test(note);
    signals.push({ slot, preference, valueKey, detail: quote, scope: permanent ? 'account' : 'draft' });
    if (signals.length === 5) break;
  }
  return signals;
}

function newEntry(s, at, source) {
  return {
    id: uid('pref'),
    dimension: s.slot.split('.')[0],
    slot: s.slot,
    preference: s.preference,
    valueKey: s.valueKey,
    status: 'observed',
    scope: s.scope,
    source,
    evidenceCount: 0,
    sourceDraftIds: [],
    evidence: [],
    firstSeenAt: at,
    lastSeenAt: at,
    updatedAt: at,
  };
}
function stateRecord(accountId, prior, entries) {
  const fields = { accountId, entries };
  return prior ? changed(prior, fields) : make('account_memory', { id: stateId(accountId), ...fields });
}
function activate(entries, entry, at) {
  const active = entries.find((e) => e.slot === entry.slot && e.id !== entry.id && e.status === 'active');
  if (active) {
    active.status = 'superseded';
    active.updatedAt = at;
    entry.previousPreference = active.preference;
  }
  entry.status = 'active';
  entry.updatedAt = at;
}
function boundedHistory(entries) {
  // Keep tombstones for removed and superseded preferences. Only a new, explicit account-wide
  // request can revive their value; repeated historical evidence must never re-enable them.
  const waiting = entries
    .filter((e) => e.status === 'observed')
    .sort((a, b) => b.evidenceCount - a.evidenceCount || b.lastSeenAt - a.lastSeenAt);
  const retained = new Set(waiting.slice(0, 64).map((e) => e.id));
  return entries
    .filter((e) => e.status !== 'observed' || retained.has(e.id))
    .map((e) => {
      if (e.status === 'removed' || e.status === 'superseded') {
        const { id, slot, valueKey, status, updatedAt } = e;
        return { id, slot, valueKey, status, updatedAt };
      }
      return {
        ...e,
        evidence: (e.evidence || []).slice(-5),
        sourceDraftIds: (e.sourceDraftIds || []).slice(-8),
      };
    });
}

export async function memoryEventRows(accountId, event) {
  requireThat(
    accountId &&
      kindSet.has(event?.kind) &&
      text(event.eventId, 180) === event.eventId &&
      !!event.eventId &&
      event.draftId,
    400,
    'A dated draft learning event is required.',
  );
  const [account, draft] = await Promise.all([need(accountId, 'account'), need(event.draftId, 'draft')]);
  requireThat(draft.data.accountId === account.id, 403, 'That draft belongs to a different account.');
  const receiptId = 'mem_event_' + (await digest(JSON.stringify([accountId, event.eventId])));
  if (await get(receiptId, 'memory_event')) return [];
  const now = clock(),
    at = Number.isFinite(event.at) && event.at > 0 ? Math.min(now, event.at) : now;
  const receipt = make('memory_event', { id: receiptId, accountId, draftId: draft.id, at });
  const signals = event.kind === 'edit' ? editSignals(event.before, event.after) : feedbackSignals(event);
  if (!signals.length) return [receipt];
  const state = await get(stateId(accountId), 'account_memory');
  const entries = structuredClone(entriesOf(state));
  let family = draft;
  const visited = new Set([draft.id]);
  while (family.data.parentId && !visited.has(family.data.parentId) && visited.size < 32) {
    const prior = await get(family.data.parentId, 'draft');
    if (!prior || prior.data.accountId !== accountId) break;
    family = prior;
    visited.add(prior.id);
  }
  const additions = [];
  let dirty = false;
  for (const s of signals) {
    const matches = entries
      .filter((e) => e.slot === s.slot && e.valueKey === s.valueKey)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    let entry = matches[0];
    const retired = entry && ['removed', 'superseded'].includes(entry.status);
    if (retired && (s.scope !== 'account' || at <= entry.updatedAt)) continue;
    if (!entry || retired) {
      entry = newEntry(s, at, event.kind === 'edit' ? 'edit' : 'feedback');
      entries.push(entry);
    }
    const markerId =
      'mem_seen_' + (await digest(JSON.stringify([accountId, entry.id, entry.valueKey, family.id])));
    const already = await get(markerId, 'memory_evidence');
    if (!already) {
      additions.push(
        make('memory_evidence', { id: markerId, accountId, draftId: draft.id, entryId: entry.id, at }),
      );
      entry.evidenceCount++;
      entry.sourceDraftIds.push(draft.id);
      entry.evidence.push({ draftId: draft.id, at, kind: event.kind, detail: s.detail });
      dirty = true;
    }
    entry.lastSeenAt = Math.max(entry.lastSeenAt, at);
    entry.firstSeenAt = Math.min(entry.firstSeenAt, at);
    const active = entries.find((e) => e.slot === s.slot && e.status === 'active');
    const latestChange = Math.max(
      0,
      ...entries.filter((e) => e.slot === s.slot && e.status !== 'observed').map((e) => e.updatedAt),
    );
    if (s.scope === 'account' && at >= latestChange) {
      entry.scope = 'account';
      entry.preference = s.preference;
      entry.source = 'feedback';
      activate(entries, entry, at);
      dirty = true;
    } else if (entry.evidenceCount >= 2 && !active && at >= latestChange) {
      activate(entries, entry, at);
      dirty = true;
    }
  }
  return [receipt, ...additions, ...(dirty ? [stateRecord(accountId, state, boundedHistory(entries))] : [])];
}

function manualSlot(input, dimension) {
  if (input.slot) {
    requireThat(
      knownSlot(input.slot) && input.slot.split('.')[0] === dimension,
      400,
      'Choose a matching preference category.',
    );
    return input.slot;
  }
  return dimension + '.custom-' + crypto.randomUUID().slice(0, 10);
}

export async function manageMemory(accountId, input) {
  await need(accountId, 'account');
  const state = await get(stateId(accountId), 'account_memory');
  requireThat(
    Number.isInteger(input?.revision) && input.revision === (state?.version || 0),
    409,
    'Account memory changed. Refresh before editing it.',
  );
  const entries = structuredClone(entriesOf(state)),
    at = clock(),
    action = input.action;
  requireThat(['add', 'edit', 'confirm', 'remove'].includes(action), 400, 'Choose a memory action.');
  const preference = compact(input.preference, 180);
  if (action === 'add') {
    requireThat(
      dimensions.includes(input.dimension) && preference.length >= 3,
      400,
      'Enter a dimension and a preference.',
    );
    const slot = manualSlot(input, input.dimension),
      valueKey = slug(preference) || 'custom';
    const entry = newEntry({ slot, valueKey, preference, scope: 'account' }, at, 'manual');
    entries.push(entry);
    activate(entries, entry, at);
  } else {
    const entry = entries.find((e) => e.id === input.id && ['observed', 'active'].includes(e.status));
    requireThat(entry, 404, 'This preference is unavailable for this account.');
    if (action === 'remove') {
      entry.status = 'removed';
      entry.updatedAt = at;
    } else {
      if (action === 'edit') {
        requireThat(preference.length >= 3, 400, 'Enter a preference.');
        if (preference !== entry.preference) {
          // Retire the previous value so future automatic observations cannot undo this correction.
          entries.push({ ...structuredClone(entry), id: uid('pref'), status: 'removed', updatedAt: at });
          entry.previousPreference = entry.preference;
          entry.preference = preference;
          entry.valueKey = slug(preference) || entry.valueKey;
          entry.evidenceCount = 0;
          entry.sourceDraftIds = [];
          entry.evidence = [];
          entry.firstSeenAt = at;
        }
      }
      entry.lastSeenAt = at;
      entry.source = 'manual';
      entry.scope = 'account';
      activate(entries, entry, at);
    }
  }
  await commit(stateRecord(accountId, state, boundedHistory(entries)));
  return accountMemory(accountId);
}
