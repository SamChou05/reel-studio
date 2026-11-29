// Carry only visible creative choices across edits. Source URLs, user contacts, file locations,
// provider metadata, model prompts and full plans have no place in the new planning brief.
function copy(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/["'](?:~?\/|[A-Za-z]:\\)[^"'\n]+["']/g, ' ')
    .replace(
      /(?:^|\s)(?:~?\/(?:[\w.-]+\/)+[^\s,;]+|(?:[\w.-]+\/)+[\w.-]+\.(?:png|jpe?g|mp4|mov|json|wav|m4a|pdf|mjs|ts))(?=\s|$|[,;])/gi,
      ' ',
    )
    .replace(/\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/gi, ' ')
    .replace(/(?:https?:\/\/|www\.)[^\s<>()]+/gi, ' ')
    .replace(/(?:^|\s)(?:~?\/(?:Users|home|tmp|var|private|mnt|opt|workspace)\/|[a-z]:\\)[^\s]+/gi, ' ')
    .replace(/\b(?:acct|ref|job|draft|lease|media|pref)_[\w-]{6,}(?:\.mp4)?\b/gi, ' ')
    .replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, ' ')
    .replace(/(?:^|\s)\+\d[\d(). -]{6,}\d\b/g, ' ')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{10,}|Bearer\s+[\w.=-]{8,})\b/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const seconds = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(180, n)) : 0);
const rounded = (n) => Math.round(n * 100) / 100;
const allowed = (v, options) => (options.includes(v) ? v : undefined);
const views = [
  'phase',
  'exterior',
  'structure',
  'operation',
  'result',
  'package',
  'cutaway',
  'memory',
  'dispatch',
  'one-lane',
  'lanes',
  'outputs',
  'payoff',
  'fetch',
  'decode',
  'registers',
  'alu',
  'writeback',
];
function visibleScenes(draft, plan) {
  const rows = Array.isArray(plan.scenes) ? plan.scenes.slice(0, 80) : [];
  const full = rows.reduce((sum, s) => sum + seconds(s?.duration), 0);
  const start = Math.min(full, seconds(draft.trimStart)),
    end = Math.max(start, full - seconds(draft.trimEnd));
  let position = 0;
  const output = [];
  for (const scene of rows) {
    const next = position + seconds(scene?.duration);
    const from = Math.max(start, position),
      to = Math.min(end, next);
    position = next;
    if (to - from < 0.01) continue;
    const p = scene.presentation || {};
    output.push({
      at: rounded(from - start),
      duration: rounded(to - from),
      headline: copy(scene.headline, 75),
      ...(copy(scene.detail, 95) ? { detail: copy(scene.detail, 95) } : {}),
      ...(copy(scene.role, 48) ? { role: copy(scene.role, 48) } : {}),
      ...(allowed(p.view, views) ? { view: p.view } : {}),
      ...(allowed(p.phase, ['exterior', 'structure', 'operation', 'result']) ? { phase: p.phase } : {}),
      ...(allowed(p.framing, ['wide', 'medium', 'detail']) ? { framing: p.framing } : {}),
      ...(allowed(p.transition, ['cut', 'dissolve', 'wipe', 'push-in']) ? { transition: p.transition } : {}),
      ...(/^#[a-f\d]{6}$/i.test(scene.color || '') ? { color: scene.color } : {}),
    });
  }
  const scenes =
    output.length <= 12
      ? output
      : Array.from({ length: 12 }, (_, i) => output[Math.round(((output.length - 1) * i) / 11)]);
  return { duration: rounded(end - start), scenes };
}

export function previousCut(child, parent, refId) {
  if (
    !child?.parentId ||
    child.parentId !== parent?.id ||
    child.id === parent.id ||
    !child.accountId ||
    parent.accountId !== child.accountId ||
    !refId ||
    parent.refId !== refId ||
    child.refId !== refId ||
    !parent.plan ||
    !parent.mediaId
  )
    return null;
  const plan = parent.plan;
  const storyboard = visibleScenes(parent, plan);
  if (!storyboard.scenes.length) return null;
  const summary = {
    title: copy(parent.title ?? plan.title, 100),
    caption: copy(parent.caption ?? plan.caption, 330),
    ...storyboard,
  };
  const creative = {
    diagram: ['gpu-parallel-lanes', 'model-training', 'gradient-descent'],
    format: ['pixel-explainer', 'animated-illustration'],
    visualMode: ['reference', 'pixel-score', 'illustrated'],
    motionArc: ['steady', 'accelerating'],
    visualTreatment: ['machine-cutaway', 'gpu-cooling', 'model-training'],
    audioMode: ['quiet', 'score', 'narration'],
    soundPreference: ['quiet', 'score', 'narration'],
    voiceover: ['on', 'off'],
  };
  for (const [k, options] of Object.entries(creative)) if (allowed(plan[k], options)) summary[k] = plan[k];
  return summary;
}
