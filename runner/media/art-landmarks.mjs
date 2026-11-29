import { roles } from './art-brief.mjs';

// An optional registration step for independent foreground motion. Coordinates are local
// to each quadrant, never relative to the full sheet. Ambiguous objects stay unregistered.
export const registrationInstructions = [
  'After generating the sheet, visually inspect its actual pixels. If the generation result does not show you the pixels, use view_image on that single newly generated image. Never generate a second image.',
  'Return one compact JSON object keyed by establish, cutaway, mechanism and payoff. Each may contain a focus point {x,y} for its visible subject. Coordinates are normalized to the individual square quadrant, top-left at 0,0 and bottom-right at 1,1. Do not use coordinates of the entire atlas.',
  'For any subject, each role may also contain callouts:[{label,x,y}] for up to three clearly visible, confidently identifiable parts. Use a concise ordinary part name up to 22 characters. Each role may contain paths:[{from:{x,y},to:{x,y}}] for up to three clearly drawn, directionally established circuit traces, fluid passages or motion paths. Follow a single observed straight section. Omit a path if its direction or physical route cannot be confirmed.',
  'Only if this is a GPU illustration with visible features, also give establish.fans as an array of 1–4 fan centers plus radii {x,y,rx,ry} for the fan rotor; cutaway.die, .cooler, .finStack and .memory as points for clearly resolved parts; mechanism.lanes as distinct rows {y,inX,midX,outX} only for visible nearly-horizontal left-to-right paths; and payoff.screen, .display as points for the monitor image and its enlarged subpixels respectively.',
  'Omit uncertain landmarks. If you cannot inspect the output or determine a position, use {}. Give only observed image coordinates. Do not print an image, image bytes, filepath or explanatory prose in the final message.',
].join('\n');

const finite = (n, min, max) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
function point(o) {
  return o && finite(o.x, 0, 1) && finite(o.y, 0, 1) ? { x: o.x, y: o.y } : null;
}

export function observedLandmarks(message) {
  let value;
  try {
    value = JSON.parse(
      String(message || '')
        .trim()
        .replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/g, ''),
    );
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const anchors = Object.fromEntries(roles.map((role) => [role, {}]));
  for (const role of roles) {
    const focus = point(value[role]?.focus);
    if (focus) anchors[role].focus = focus;
    const observed = value[role];
    if (Array.isArray(observed?.callouts)) {
      const callouts = [];
      for (const item of observed.callouts.slice(0, 6)) {
        const pos = point(item);
        const label = typeof item?.label === 'string' ? item.label.trim().replace(/\s+/g, ' ') : '';
        if (pos && /^[\p{L}\p{N}][\p{L}\p{N} \-–/]{0,21}$/u.test(label)) callouts.push({ label, ...pos });
        if (callouts.length === 3) break;
      }
      if (callouts.length) anchors[role].callouts = callouts;
    }
    if (Array.isArray(observed?.paths)) {
      const paths = [];
      for (const entry of observed.paths.slice(0, 6)) {
        const from = point(entry?.from);
        const to = point(entry?.to);
        if (from && to && Math.hypot(to.x - from.x, to.y - from.y) >= 0.06) paths.push({ from, to });
        if (paths.length === 3) break;
      }
      if (paths.length) anchors[role].paths = paths;
    }
  }
  const fans = value.establish?.fans;
  if (Array.isArray(fans)) {
    const usable = fans
      .filter((fan) => point(fan) && finite(fan.rx, 0.025, 0.32) && finite(fan.ry, 0.025, 0.32))
      .slice(0, 4);
    if (usable.length) anchors.establish.fans = usable.map(({ x, y, rx, ry }) => ({ x, y, rx, ry }));
  }
  for (const field of ['die', 'cooler', 'finStack', 'memory']) {
    const pos = point(value.cutaway?.[field]);
    if (pos) anchors.cutaway[field] = pos;
  }
  if (
    anchors.cutaway.cooler &&
    anchors.cutaway.die &&
    anchors.cutaway.cooler.y + 0.12 < anchors.cutaway.die.y
  )
    anchors.cutaway.layers = true;
  const lanes = value.mechanism?.lanes;
  if (Array.isArray(lanes)) {
    const valid = lanes
      .filter(
        (row) =>
          row &&
          finite(row.y, 0.025, 0.975) &&
          finite(row.inX, 0, 1) &&
          finite(row.midX, 0, 1) &&
          finite(row.outX, 0, 1) &&
          row.inX + 0.06 < row.midX &&
          row.midX + 0.06 < row.outX,
      )
      .sort((a, b) => a.y - b.y)
      .filter((row, i, rows) => i === 0 || row.y - rows[i - 1].y > 0.045)
      .slice(0, 8);
    if (valid.length >= 2)
      anchors.mechanism.lanes = valid.map(({ y, inX, midX, outX }) => ({ y, inX, midX, outX }));
  }
  for (const field of ['screen', 'display']) {
    const pos = point(value.payoff?.[field]);
    if (pos) anchors.payoff[field] = pos;
  }
  return Object.values(anchors).some((group) => Object.keys(group).length) ? anchors : null;
}
