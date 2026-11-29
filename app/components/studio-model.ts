export type Platform = 'instagram' | 'tiktok' | 'youtube';
export const platforms: Record<Platform, string> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
  youtube: 'YouTube',
};
export type VisualMode = 'reference' | 'pixel-score' | 'illustrated';
export type Brief = {
  visualMode?: VisualMode;
  name: string;
  handle: string;
  platform: Platform;
  about: string;
  tone: string;
};
export type Account = Brief & {
  id: string;
  canPublish: boolean;
  externalId?: string;
};
export type Recommendation = Omit<Brief, 'handle'> & {
  handle?: string;
  accountId: string | null;
  reason: string;
};
export type Inspection = {
  mode: string;
  scope: string;
  duration: number | null;
  sampleCount: number | null;
  summary: string;
  opening: string;
  palette?: string;
  framing?: string;
  storyPrinciple?: string;
  pacing: string;
  audioStatus: string;
  audioDescription: string;
  audioMeasuredThrough?: number | null;
  audioEvents?: { start: number; end: number | null; label: string }[];
  timingPrecision?: string;
  beats: {
    start: number;
    end: number | null;
    role: string;
    visual: string;
    overlay: string;
    motion: string;
    transition: string;
  }[];
};
export type Source = {
  followups?: { id: string; note: string }[];
  combinedInto?: string;
  inspection?: Inspection | null;
  id: string;
  url: string | null;
  note: string;
  source: 'app' | 'imessage';
  createdAt: string;
  status:
    | 'received'
    | 'needs_review'
    | 'needs_source'
    | 'assigned'
    | 'combined';
  accountId: string | null;
  attachmentId: string | null;
  suggestion: Recommendation | null;
  message: string;
};
export type Draft = {
  supportsGpuTreatment?: boolean;
  supportsTrainingTreatment?: boolean;
  trainingSoundtrack?: string;
  soundtrackFallback?: boolean;
  soundtrackLabel?: string;
  summary?: string;
  preferencesUsed?: { dimension: string; preference: string }[];
  soundMarks?: { at: number; label: string }[];
  parentId?: string;
  revisionDirection?: string;
  formatMapping?: {
    storyPrinciple: string;
    mappedBeats: {
      sourceStart: number;
      sourceEnd: number;
      role: string;
      adaptation: string;
    }[];
  } | null;
  id: string;
  refId: string;
  accountId: string;
  title: string;
  caption: string;
  trimStart: number;
  trimEnd: number;
  sourceDuration: number | null;
  duration: number | null;
  status:
    | 'queued'
    | 'rendering'
    | 'ready'
    | 'failed'
    | 'publishing'
    | 'published'
    | 'publish_failed';
  mediaId: string | null;
  message: string;
  createdAt: string;
  postUrl: string | null;
  revision: number;
  canEdit?: boolean;
  canRetryPublish?: boolean;
  instagramPublishIssue: string;
};
export type Studio = {
  accounts: Account[];
  references: Source[];
  drafts: Draft[];
  worker: {
    online: boolean;
    messaging: boolean;
    renderHost?: 'mac' | 'server' | null;
    messagingLine?: string | null;
    instagramConnectAvailable?: boolean;
    instagramConnectOnMac?: boolean;
    publishingAccounts?: Array<{
      platform: Platform;
      handle: string;
      externalId: string;
    }>;
  };
  exampleAvailable: boolean;
};
export function agentNumber(worker: Studio['worker']) {
  const line = worker.messagingLine || '';
  return worker.messaging && /^\+[1-9]\d{6,14}$/.test(line) ? line : '';
}
export const draftStatus: Record<Draft['status'], string> = {
  queued: 'Queued',
  rendering: 'Rendering',
  ready: 'Ready',
  failed: 'Render failed',
  publishing: 'Publishing',
  published: 'Published',
  publish_failed: 'Publishing failed',
};
export const sourceStatus: Record<Source['status'], string> = {
  received: 'Received',
  needs_review: 'Review account',
  needs_source: 'Source needed',
  assigned: 'Assigned',
  combined: 'Included with original',
};
export function safeUrl(value?: string | null) {
  if (!value) return '';
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}
export function sourceTitle(ref: Source) {
  if (ref.note?.trim()) {
    const line = ref.note.trim().split('\n')[0];
    return line.length > 96 ? line.slice(0, 95).trimEnd() + '…' : line;
  }
  const url = safeUrl(ref.url);
  if (url) return new URL(url).hostname.replace(/^www\./, '') + ' reference';
  return ref.attachmentId ? 'Uploaded reference' : 'Reference';
}
export const exampleAccountId = 'acct_example';
export function accountName(account: Account) {
  return account.id === exampleAccountId
    ? 'Example · ' + account.name
    : account.name;
}
export function accountLabel(account?: Account) {
  return account
    ? (account.handle
        ? account.handle.startsWith('@')
          ? account.handle
          : '@' + account.handle
        : account.name) +
        ' · ' +
        platforms[account.platform]
    : 'Unassigned';
}
export function initials(value: string) {
  return (
    value
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('') || '–'
  );
}
export function shortDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : '';
}
export function timecode(seconds: number) {
  const tenths = Math.round(seconds * 10),
    minutes = Math.floor(tenths / 600);
  const whole = Math.floor((tenths % 600) / 10)
    .toString()
    .padStart(2, '0');
  return minutes + ':' + whole + (tenths % 10 ? '.' + (tenths % 10) : '');
}

export function seconds(n?: number | null) {
  return n == null || !Number.isFinite(n)
    ? '—'
    : Math.round(n * 10) / 10 + ' s';
}
export class StudioError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' = 'GET',
  body?: FormData | object,
): Promise<T> {
  const multipart = body instanceof FormData;
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers:
      body && !multipart ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? (multipart ? body : JSON.stringify(body)) : undefined,
  });
  const result = await response.json().catch(() => null);
  if (result === null && response.ok)
    throw new StudioError(
      response.redirected
        ? 'Sign in to open your workspace.'
        : 'The workspace returned an unreadable response.',
      response.redirected ? 401 : 502,
    );
  if (!response.ok) {
    const error =
      result && typeof result === 'object' && 'error' in result
        ? result.error
        : null;
    throw new StudioError(
      typeof error === 'string'
        ? error
        : 'The request failed. Please try again.',
      response.status,
    );
  }
  return result as T;
}
