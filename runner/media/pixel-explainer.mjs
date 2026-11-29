// The working diagrams are drawn on a 160-pixel-wide instrument plate.
// Integer pixels keep moving parts, annotations and edges coherent on playback.
import { prepareGpuSequence } from './editor-cues.mjs';
import { createCanvas } from '@napi-rs/canvas';
import { createPixelMotion, createPictureTiming, emphasizePicture } from './pixel-motion.mjs';

const W = 160,
  H = 148,
  TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (v) => {
  v = clamp(v);
  return v * v * (3 - 2 * v);
};
const theme = {
  paper: '#f1ead8',
  light: '#a5b6c0',
  muted: '#6d8391',
  dark: '#172632',
  shadow: '#1c303e',
  steel: '#426071',
  edge: '#8fa6b1',
  grid: '#344651',
  copper: '#edaa69',
  rust: '#ae6848',
  bright: '#ffd29a',
  teal: '#39c2ad',
  mint: '#adf2cf'
};
// Hand-set 3×5 letterforms for small, fixed-size callouts.
const letters = {
  A: '2,5,7,5,5',
  B: '6,5,6,5,6',
  C: '3,4,4,4,3',
  D: '6,5,5,5,6',
  E: '7,4,6,4,7',
  F: '7,4,6,4,4',
  G: '3,4,5,5,3',
  H: '5,5,7,5,5',
  I: '7,2,2,2,7',
  J: '1,1,1,5,2',
  K: '5,5,6,5,5',
  L: '4,4,4,4,7',
  M: '5,7,7,5,5',
  N: '5,7,7,7,5',
  O: '2,5,5,5,2',
  P: '6,5,6,4,4',
  Q: '2,5,5,7,3',
  R: '6,5,6,5,5',
  S: '3,4,2,1,6',
  T: '7,2,2,2,2',
  U: '5,5,5,5,7',
  V: '5,5,5,5,2',
  W: '5,5,7,7,5',
  X: '5,5,2,5,5',
  Y: '5,5,2,2,2',
  Z: '7,1,2,4,7',
  0: '7,5,5,5,7',
  1: '2,6,2,2,7',
  2: '6,1,2,4,7',
  3: '6,1,2,1,6',
  4: '5,5,7,1,1',
  5: '7,4,6,1,6',
  6: '3,4,6,5,2',
  7: '7,1,2,2,2',
  8: '2,5,2,5,2',
  9: '2,5,3,1,6',
  '.': '0,0,0,0,2',
  '-': '0,0,7,0,0',
  '+': '0,2,7,2,0',
  '=': '0,7,0,7,0',
  '/': '1,1,2,4,4',
  '(': '1,2,2,2,1',
  ')': '4,2,2,2,4',
  '²': '6,1,2,7,0',
  ':': '0,2,0,2,0'
};
const glyphs = Object.fromEntries(Object.entries(letters).map(([k, v]) => [k, v.split(',').map(Number)]));
function rect(c, x, y, w, h, color) {
  c.fillStyle = color;
  c.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
}
function line(c, x0, y0, x1, y1, color, width = 1) {
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0),
    dy = -Math.abs(y1 - y0),
    sx = x0 < x1 ? 1 : -1,
    sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  c.fillStyle = color;
  for (;;) {
    c.fillRect(x0 - (width >> 1), y0 - (width >> 1), width, width);
    if (x0 === x1 && y0 === y1) return;
    const e = 2 * err;
    if (e >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}
function disk(c, x, y, r, color) {
  c.fillStyle = color;
  for (let dy = -r; dy <= r; dy++) {
    const dx = Math.floor(Math.sqrt(r * r - dy * dy));
    c.fillRect(Math.round(x) - dx, Math.round(y) + dy, 2 * dx + 1, 1);
  }
}
const mappedDrawing = new WeakMap();
function annotation(c, value, x, y, color = theme.paper) {
  const drawing = mappedDrawing.get(c);
  if (drawing?.showLabels === false) return;
  if (drawing?.viewport) {
    const { left, top, w, h } = drawing.viewport;
    const length = String(value).length * 4 - 1;
    const visibleX = clamp(x, Math.ceil(left + 3), Math.floor(left + w - length - 3));
    const visibleY = clamp(y, Math.ceil(top + 3), Math.floor(top + h - 8));
    if (visibleX !== x || visibleY !== y) {
      rect(c, visibleX - 2, visibleY - 2, length + 4, 9, drawing.background);
      x = visibleX;
      y = visibleY;
    }
  }
  text(c, value, x, y, color);
}
function text(c, value, x, y, color = theme.paper) {
  let xx = Math.round(x);
  c.fillStyle = color;
  for (const ch of String(value).toUpperCase()) {
    const g = glyphs[ch];
    if (g)
      for (let yy = 0; yy < 5; yy++)
        for (let col = 0; col < 3; col++)
          if (g[yy] & (4 >> col)) c.fillRect(xx + col, Math.round(y) + yy, 1, 1);
    xx += 4;
  }
}
function arrow(c, x0, y0, x1, y1, color) {
  line(c, x0, y0, x1, y1, color);
  const a = Math.atan2(y1 - y0, x1 - x0);
  for (const turn of [-0.62, 0.62])
    line(c, x1, y1, x1 - 4 * Math.cos(a + turn), y1 - 4 * Math.sin(a + turn), color);
}
function plate(c, bg, grid) {
  const style = mappedDrawing.get(c);
  rect(c, 0, 0, W, H, style?.background || bg);
  if (style && style.backdrop !== 'grid') return;
  for (let y = 5; y < H; y += 8) for (let x = 4; x < W; x += 8) rect(c, x, y, 1, 1, grid);
}
function leader(c, label, x, y, anchorX, anchorY, color, fromRight = false) {
  if (mappedDrawing.get(c)?.showLabels === false) return;
  const length = label.length * 4 - 1;
  const viewport = mappedDrawing.get(c)?.viewport;
  if (viewport) {
    x = clamp(x, viewport.left + 3, viewport.left + viewport.w - length - 3);
    y = clamp(y, viewport.top + 3, viewport.top + viewport.h - 8);
    if (
      anchorX < viewport.left ||
      anchorX > viewport.left + viewport.w ||
      anchorY < viewport.top ||
      anchorY > viewport.top + viewport.h
    )
      return;
  }
  const start = fromRight ? x : x + length;
  rect(c, x - 2, y - 2, length + 4, 9, '#1e3039');
  text(c, label, x, y, color);
  const turn = fromRight ? start - 5 : start + 5;
  line(c, start + (fromRight ? -1 : 1), y + 2, turn, y + 2, color);
  line(c, turn, y + 2, anchorX, anchorY, color);
  rect(c, anchorX - 1, anchorY - 1, 3, 3, color);
}

const hubX = 80,
  hubY = 75,
  channelOuter = 46,
  emptyInner = 35,
  rollerPath = 36,
  rollerRadius = 8;
const tail = 39,
  midway = (channelOuter + emptyInner) / 2,
  capLength = Math.PI * midway;
function pumpPoints(t) {
  const start = Math.PI * 1.44 + t * 0.66;
  return [0, 1, 2].map((k) => {
    const a = start + (k * TAU) / 3;
    return { a, x: hubX + Math.cos(a) * rollerPath, y: hubY + Math.sin(a) * rollerPath };
  });
}
function channelAt(s, rollers) {
  const arc = clamp((s - tail) / midway, 0, Math.PI),
    a = Math.PI + arc;
  const dx = Math.cos(a),
    dy = Math.sin(a);
  const baseY = hubY + Math.max(0, tail - s, s - tail - capLength);
  // Intersect the outward cross-section with each physical roller circle.
  // Tangent straight inlet/outlet segments use the same computation as the curved track.
  let inner = emptyInner;
  for (const roller of rollers) {
    const rx = roller.x - hubX,
      ry = roller.y - baseY;
    const along = dx * rx + dy * ry,
      across = dx * ry - dy * rx;
    if (Math.abs(across) < rollerRadius)
      inner = Math.max(inner, along + Math.sqrt(rollerRadius ** 2 - across ** 2));
  }
  inner = Math.min(channelOuter - 2, inner);
  return { dx, dy, baseY, inner };
}
function radial(c, q, r0, r1, color) {
  line(c, hubX + q.dx * r0, q.baseY + q.dy * r0, hubX + q.dx * r1, q.baseY + q.dy * r1, color);
}
function pump(c, time, stage) {
  plate(c, '#22333d', '#344852');
  const rollers = pumpPoints(time);
  // Cast housing and cutaway race, lit from the upper-left.
  rect(c, 39, 59, 82, 56, '#182932');
  rect(c, 41, 64, 78, 48, '#395461');
  disk(c, hubX, hubY, 54, '#152932');
  disk(c, hubX, hubY - 2, 53, '#55727f');
  disk(c, hubX, hubY - 2, 50, '#344b59');
  disk(c, hubX, hubY, 46, '#1c303c');
  disk(c, hubX, hubY, 33, '#2b414e');
  disk(c, hubX, hubY, 31, '#223540');
  for (const side of [-1, 1]) {
    rect(c, hubX + side * 49 - 3, 75, 7, 40, theme.steel);
    rect(c, hubX + side * 49 - 2, 77, 2, 35, theme.edge);
    rect(c, hubX + side * 35 - 7, 117, 14, 4, '#1a2a33');
  }
  const route = tail * 2 + capLength;
  const sections = [];
  for (let s = 0; s <= route; s += 0.35) {
    const q = channelAt(s, rollers);
    sections.push({ s, q, fluidMin: q.inner + 1.45, fluidMax: channelOuter - 1.5 });
    radial(c, q, q.inner, channelOuter, theme.paper);
  }
  // Draw successive materials in separate passes: adjacent rasterized cross-sections overlap.
  for (const { q, fluidMin, fluidMax } of sections) {
    if (fluidMax - fluidMin > 0.75) radial(c, q, fluidMin, fluidMax, theme.teal);
  }
  for (const { s, q, fluidMin, fluidMax } of sections) {
    const phase = (((s - time * 0.66 * midway) % 17) + 17) % 17;
    if (phase < 2.4 && fluidMax - fluidMin > 2.5)
      radial(c, q, (fluidMin + fluidMax) / 2, Math.min(fluidMax, (fluidMin + fluidMax) / 2 + 1), theme.mint);
  }
  for (const r of rollers) {
    line(c, hubX, hubY + 1, r.x, r.y + 2, theme.dark, 9);
    line(c, hubX, hubY, r.x, r.y, theme.rust, 8);
    line(c, hubX - 1, hubY - 1, r.x - 1, r.y - 1, theme.copper, 4);
    disk(c, r.x, r.y, rollerRadius, theme.dark);
    disk(c, r.x, r.y, rollerRadius - 1, theme.edge);
    disk(c, r.x, r.y, rollerRadius - 3, '#516c79');
    disk(c, r.x, r.y, 3, theme.light);
    // The contact surface rolls opposite the carrier's direction against the fixed tube.
    const spin = (-time * 0.66 * rollerPath) / rollerRadius + r.a;
    line(
      c,
      r.x - 2 * Math.cos(spin),
      r.y - 2 * Math.sin(spin),
      r.x + 2 * Math.cos(spin),
      r.y + 2 * Math.sin(spin),
      theme.shadow
    );
  }
  disk(c, hubX, hubY, 10, theme.dark);
  disk(c, hubX, hubY, 8, theme.copper);
  disk(c, hubX, hubY, 5, theme.rust);
  disk(c, hubX, hubY, 3, theme.bright);
  for (const [x, y] of [
    [47, 40],
    [113, 40],
    [51, 103],
    [109, 103]
  ]) {
    disk(c, x, y, 2, theme.edge);
    line(c, x - 1, y, x + 1, y, theme.shadow);
  }
  // These external arrows identify the fixed tube ports; the colored tracers stay inside.
  arrow(c, 28, 119, 28, 106, theme.mint);
  arrow(c, 132, 106, 132, 119, theme.mint);
  annotation(c, 'INLET', 19, 126, theme.mint);
  annotation(c, 'OUTLET', 124, 126, theme.mint);
  const active = rollers.reduce((best, v) => (v.y < best.y ? v : best));
  if (stage === 0) {
    leader(c, 'TUBE', 8, 13, 46, 46, theme.paper);
    leader(c, 'ROLLER', 124, 16, active.x + 3, active.y - 4, theme.bright, true);
  } else if (stage === 1) {
    const phase = Math.atan2(active.y - hubY, active.x - hubX);
    leader(c, 'PINCH', 9, 13, hubX + Math.cos(phase) * 45, hubY + Math.sin(phase) * 45, theme.bright);
  } else if (stage === 2) {
    // Point between consecutive occlusions on the upper half of the race.
    const upper = rollers
      .map((r) => ((r.a % TAU) + TAU) % TAU)
      .filter((a) => a >= Math.PI)
      .sort((a, b) => a - b);
    const middle =
      upper.length === 2
        ? (upper[0] + upper[1]) / 2
        : upper[0] < 1.5 * Math.PI
          ? (upper[0] + TAU) / 2
          : (Math.PI + upper[0]) / 2;
    leader(
      c,
      'LIQUID',
      8,
      13,
      hubX + midway * Math.cos(middle),
      hubY + midway * Math.sin(middle),
      theme.mint
    );
  } else {
    const angle = Math.max(Math.PI, ((Math.atan2(active.y - hubY, active.x - hubX) + TAU) % TAU) - 0.65);
    leader(c, 'REFILL', 8, 13, hubX + midway * Math.cos(angle), hubY + midway * Math.sin(angle), theme.mint);
  }
}
const weightX = (w) => 27 + w * 17.8,
  lossY = (l) => 100 - l * 6.8;
const loss = (w) => (w - 3) ** 2;
function gradient(c, stage, p) {
  const lavender = '#c6b6ee',
    aqua = '#8bddc8',
    purple = '#6d768e',
    curve = '#899fbd',
    copper = theme.copper;
  plate(c, '#262b40', '#343a51');
  text(c, 'LOSS', 5, 8, lavender);
  text(c, 'L=(W-3)²', 100, 8, lavender);
  for (const l of [0, 3, 6, 9]) {
    const y = lossY(l);
    for (let x = 27; x < 144; x += 3) rect(c, x, y, 1, 1, '#465068');
    text(c, String(l), 17, y - 2, purple);
    line(c, 24, y, 27, y, purple);
  }
  for (const w of [0, 1, 2, 3, 4, 5, 6]) {
    const x = weightX(w);
    line(c, x, 100, x, 102, purple);
    text(c, String(w), x - 1, 105, purple);
  }
  line(c, 27, 24, 27, 100, purple);
  line(c, 27, 100, 140, 100, purple);
  text(c, 'WEIGHT', 119, 113, lavender);
  for (let i = 0; i < 142; i++) {
    const w0 = (i / 142) * 6,
      w1 = ((i + 1) / 142) * 6;
    const drawn = stage !== 0 || i / 142 <= ease((p + 0.03) / 0.42);
    line(c, weightX(w0), lossY(loss(w0)), weightX(w1), lossY(loss(w1)), drawn ? curve : '#46506a', 2);
  }
  const weights = [0, 1.5, 2.25, 2.625, 2.8125];
  const iteration =
    stage < 2
      ? 0
      : stage === 2
        ? ease((p - 0.2) / 0.51)
        : 1 + ease((p - 0.1) / 0.28) + ease((p - 0.5) / 0.26) + ease((p - 0.83) / 0.14);
  const step = Math.floor(iteration),
    blend = iteration - step;
  const w = weights[step] + ((weights[step + 1] ?? weights[step]) - weights[step]) * blend;
  const x = weightX(w),
    y = lossY(loss(w));
  if (stage === 1 || (stage === 2 && p < 0.4)) {
    const extent = stage === 1 ? ease(p / 0.42) : 1;
    line(
      c,
      weightX(-0.5 * extent),
      lossY(9 + 3 * extent),
      weightX(1.45 * extent),
      lossY(9 - 8.7 * extent),
      copper
    );
    if (extent > 0.35) leader(c, 'SLOPE -6', 63, 23, weightX(0.54), lossY(9 - 6 * 0.54), copper, true);
  }
  if (stage >= 2) {
    for (let j = 0; j <= Math.min(step, weights.length - 1); j++) {
      const v = weights[j];
      if (v < w - 0.01) disk(c, weightX(v), lossY(loss(v)), 2, aqua);
    }
    for (let i = 0; i < Math.ceil(w * 24); i++) {
      const u = i / 24,
        v = Math.min(w, (i + 1) / 24);
      line(c, weightX(u), lossY(loss(u)), weightX(v), lossY(loss(v)), aqua, 2);
    }
    text(c, 'RATE 0.25', 90, 26, copper);
  }
  disk(c, x, y, 4, '#202638');
  disk(c, x, y, 3, copper);
  rect(c, x - 1, y - 1, 2, 2, '#fff2c8');
  text(c, 'W ' + w.toFixed(2), 14, 131, theme.paper);
  text(c, 'LOSS ' + loss(w).toFixed(2), 88, 131, aqua);
}
// Rasterize small beveled parts without anti-aliased edges at fractional rotations.
function polygon(c, vertices, color) {
  const ys = vertices.map((v) => v[1]);
  for (let y = Math.ceil(Math.min(...ys)); y < Math.max(...ys); y++) {
    const hits = [];
    for (let k = 0; k < vertices.length; k++) {
      const [x1, y1] = vertices[k],
        [x2, y2] = vertices[(k + 1) % vertices.length];
      if ((y1 <= y && y < y2) || (y2 <= y && y < y1)) hits.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
    }
    hits.sort((a, b) => a - b);
    for (let h = 1; h < hits.length; h += 2)
      rect(c, Math.ceil(hits[h - 1]), y, Math.floor(hits[h]) - Math.ceil(hits[h - 1]) + 1, 1, color);
  }
}
const silicon = {
  metal: '#97afba',
  silver: '#cad9d5',
  cold: '#6dd6c1',
  gold: '#e9b563',
  steel: '#486574',
  dark: '#203646',
  board: '#326864'
};
function block(c, x, y, w, h, body, edge) {
  rect(c, x + 1, y + 2, w, h, '#172a32');
  rect(c, x, y, w, h, edge);
  rect(c, x + 1, y + 1, w - 2, h - 2, body);
}
function trace(c, points, color) {
  for (let i = 1; i < points.length; i++) line(c, ...points[i - 1], ...points[i], color);
}
function packet(c, points, progress, color, label) {
  const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]));
  let d = clamp(progress) * lengths.reduce((sum, l) => sum + l, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (d <= lengths[i] || i === lengths.length - 1) {
      const f = clamp(d / (lengths[i] || 1)),
        x = points[i][0] + (points[i + 1][0] - points[i][0]) * f,
        y = points[i][1] + (points[i + 1][1] - points[i][1]) * f;
      if (label) {
        block(c, x - 4, y - 4, 9, 9, '#243c48', color);
        text(c, label, x - 1, y - 2, color);
      } else {
        rect(c, x - 2, y - 2, 5, 5, '#172a32');
        rect(c, x - 1, y - 1, 3, 3, color);
      }
      return;
    }
    d -= lengths[i];
  }
}
function boardTraces(c) {
  for (let i = 0; i < 7; i++) {
    const y = 35 + i * 11;
    for (const side of [-1, 1]) {
      const edge = 80 + side * 65,
        inner = 80 + side * (41 + (i % 3) * 3);
      trace(
        c,
        [
          [edge, y],
          [edge - side * 8, y],
          [inner + side * 6, y - 6],
          [inner, y - 6]
        ],
        '#41616b'
      );
      rect(c, edge - 1, y - 1, 3, 3, '#7d8277');
    }
  }
}
function dieBlocks(c, x, y, w, h) {
  block(c, x, y, w, h, '#293c4e', '#b3a38e');
  for (let i = 0; i < 4; i++) {
    const dx = x + 3 + (i % 2) * Math.floor((w - 5) / 2),
      dy = y + 3 + Math.floor(i / 2) * Math.floor((h - 5) / 2);
    const ww = Math.floor((w - 6) / 2),
      hh = Math.floor((h - 6) / 2);
    rect(c, dx, dy, ww, hh, i % 2 ? '#617c88' : '#698a87');
    for (let j = 1; j < hh - 1; j += 3)
      line(c, dx + 1, dy + j, dx + ww - 2, dy + j, i % 2 ? '#344b66' : '#3c5c62');
  }
}
function coolingFan(c, x, y, a) {
  disk(c, x, y, 16, '#101f2c');
  disk(c, x, y, 14, '#384f60');
  for (let i = 0; i < 7; i++) {
    const b = a + (i * TAU) / 7;
    const vertex = (r, theta) => [x + r * Math.cos(theta), y + r * Math.sin(theta)];
    polygon(
      c,
      [vertex(3, b), vertex(13, b + 0.13), vertex(13, b + 0.4), vertex(8, b + 0.58), vertex(4, b + 0.6)],
      '#8ba6af'
    );
  }
  disk(c, x, y, 4, '#243c4a');
  disk(c, x, y, 2, '#d6c9a5');
}
function gpuCard(c, p, time, motion) {
  plate(c, '#20373a', '#314c4c');
  boardTraces(c);
  block(c, 15, 48, 126, 53, silicon.board, '#658f82');
  rect(c, 9, 43, 5, 68, silicon.metal);
  rect(c, 9, 43, 12, 3, silicon.silver);
  for (let j = 0; j < 3; j++) {
    block(c, 12, 56 + j * 12, 12, 7, '#253342', silicon.silver);
    rect(c, 13, 59 + j * 12, 7, 1, '#0e2736');
  }
  rect(c, 49, 100, 51, 7, '#825c3b');
  for (let x = 50; x < 99; x += 3) rect(c, x, 101, 2, 5, silicon.gold);
  for (const x of [39, 57, 99, 117]) {
    for (const y of [55, 83]) {
      block(c, x, y, 12, 7, '#253a46', '#698184');
      line(c, x + 3, y + 3, x + 9, y + 3, '#537779');
    }
  }
  for (let n = 0; n < 4; n++)
    trace(
      c,
      [
        [63, 62 + n * 3],
        [68 + n, 62 + n * 3],
        [75 + n, 73]
      ],
      '#86ab81'
    );
  block(c, 66, 58, 29, 29, '#4b7771', '#a49873');
  dieBlocks(c, 72, 64, 17, 17);
  const lift = motion ? motion.travel('cooler-lift', undefined, 28, 13) : ease((p - 0.18) / 0.54);
  const unlocked = motion?.travel('cooler-unlatch', undefined, 12, 5) || 0;
  const windup = motion?.anticipation('cooler-lift') || 0;
  const liftDistance = motion ? 40 : 31;
  const cy = 72 - lift * liftDistance + Math.round(windup * 2);
  // The cooler remains a solid object as it rises. The separating pins expose the gap.
  if (motion && lift > 0) {
    for (const x of [36, 119]) {
      for (let y = cy + 23; y < 66; y += 5) rect(c, x, y, 1, 2, '#56797b');
    }
    block(c, 63, 58, 35, 31, '#477d70', '#9cba9e');
    dieBlocks(c, 69, 62, 23, 22);
  }
  c.save();
  c.globalAlpha = motion ? 1 : 1 - lift;
  block(c, 26, cy - 20, 104, 40, '#465d6e', silicon.metal);
  for (let x = 27; x < 130; x += 4) line(c, x, cy - 16, x + 6, cy + 15, '#546f7d');
  coolingFan(c, 55, cy, time * 2);
  coolingFan(c, 102, cy, time * 2 + 0.4);
  if (motion) {
    const wake = motion.flash(['hook', 'resolve'], undefined, 8);
    if (wake > 0) {
      for (const fx of [55, 102]) {
        const color = wake > 0.55 ? silicon.cold : '#6d9392';
        disk(c, fx, cy, 4, color);
        disk(c, fx, cy, 2, theme.paper);
        for (const dir of [-1, 1]) line(c, fx + dir * 14, cy - 14, fx + dir * 18, cy - 18, color, 2);
      }
    }
    for (const dir of [-1, 1]) {
      const x = dir < 0 ? 29 : 125;
      const travel = Math.round(unlocked * 8) * dir;
      block(c, x - 2 + travel, cy - 3, 5, 11, unlocked ? '#cc914e' : '#697d82', silicon.gold);
      rect(c, x - 1 + travel, cy, 3, 4, '#eff0bd');
      if (motion.flash('cooler-unlatch') > 0.25) {
        line(c, x + travel + dir * 5, cy + 1, x + travel + dir * 12, cy - 3, silicon.gold, 2);
        line(c, x + travel + dir * 3, cy - 5, x + travel + dir * 4, cy - 11, silicon.silver);
      }
    }
  }
  c.restore();
  if (lift > 0.6) {
    leader(c, 'GPU DIE', 8, 13, 80, 72, silicon.gold);
    leader(c, 'MEMORY', 124, 124, 120, 87, silicon.cold, true);
  } else annotation(c, 'GRAPHICS CARD', 44, 124, silicon.silver);
}
function gpuGrid(c, time, p, motion) {
  plate(c, '#20373a', '#314c4c');
  block(c, 30, 21, 100, 108, '#2e5555', '#93ad9b');
  block(c, 38, 29, 84, 92, '#243c43', '#b29d70');
  const ignitions = motion
    ?.named(['lane-ignite', 'packet-launch', 'compute'])
    .filter((cue) => cue.frame <= motion.frame);
  const row = ignitions ? (ignitions.length - 1) % 4 : Math.min(3, Math.floor(p * 4)),
    pulse = (Math.sin(time * 3) + 1) / 2;
  for (let j = 0; j < 4; j++)
    for (let i = 0; i < 4; i++) {
      const x = 44 + i * 19,
        y = 38 + j * 18,
        active = j === row;
      const hit = active && motion?.flash(['lane-ignite', 'compute', 'packet-launch']) > 0.2;
      block(
        c,
        x,
        y,
        14,
        13,
        hit ? '#cae6c0' : active ? '#548b81' : '#3c5863',
        active ? silicon.cold : '#6e8489'
      );
      for (let k = 0; k < 3; k++)
        line(c, x + 3, y + 3 + k * 3, x + 10, y + 3 + k * 3, active && pulse > 0.25 ? '#adf1cd' : '#789594');
    }
  if (row >= 0) leader(c, 'LANES', 6, 10, 47, 44 + row * 18, silicon.cold);
  annotation(c, 'COMPUTE ARRAY', 53, 135, silicon.silver);
}

// One continuous low-resolution die. Let the audience follow the same input through
// its sectioned arithmetic block, then widen to the neighboring independent rows.
const dieWorlds = new WeakMap();
function makeDieWorld() {
  const world = createCanvas(460, 186),
    c = world.getContext('2d');
  rect(c, 0, 0, 460, 186, '#182f42');
  for (let i = 0; i < 17; i++) {
    const x = 3 + i * 28;
    block(c, x, 6, 24, 14, '#33595b', '#5c827c');
    for (let k = 0; k < 3; k++) rect(c, x + 3, 9 + k * 3, 17 - 3 * (i % 3), 1, '#71958b');
    rect(c, x + 6, 21, 2, 149, '#294957');
    block(c, x, 166, 24, 12, '#354e61', '#65808b');
  }
  for (let row = 0; row < 4; row++) {
    const y = 37 + 35 * row;
    rect(c, 0, y - 4, 460, 9, '#314e59');
    for (let x = -4; x < 460; x += 10) rect(c, x, y + 5, 5, 2, '#557071');
    block(c, 7, y - 13, 50, 27, '#354f5f', '#84a69e');
    rect(c, 13, y - 6, 33, 13, '#233b48');
    text(c, String(row + 1), 29, y - 2, silicon.cold);
    for (const x of [74, 94, 114]) {
      block(c, x, y - 9, 13, 18, '#4a6a6c', '#89a697');
      line(c, x + 3, y - 5, x + 9, y + 5, '#6d8c81', 2);
    }
    // A drawn section through the functional block: entry contacts, arithmetic unit, exit contacts.
    block(c, 153, y - 14, 130, 29, '#42605f', '#9aaf94');
    rect(c, 160, y - 9, 25, 19, '#263f4e');
    for (let k = 0; k < 5; k++) rect(c, 162 + k * 4, y - 5, 2, 10, '#70a292');
    polygon(
      c,
      [
        [188, y - 11],
        [204, y - 11],
        [214, y - 4],
        [224, y - 11],
        [251, y - 11],
        [245, y + 11],
        [201, y + 11]
      ],
      '#b2825d'
    );
    polygon(
      c,
      [
        [192, y - 9],
        [204, y - 9],
        [214, y - 2],
        [225, y - 9],
        [248, y - 9],
        [243, y + 8],
        [203, y + 8]
      ],
      '#536d67'
    );
    text(c, '2X+1', 213, y, theme.paper);
    for (let k = 0; k < 4; k++) rect(c, 254 + k * 5, y - 6, 3, 14, '#8c9f84');
    for (const x of [306, 330]) {
      block(c, x, y - 10, 18, 21, '#46626b', '#819293');
      rect(c, x + 4, y - 7, 10, 15, '#2c4759');
    }
    block(c, 366, y - 13, 74, 27, '#645e4b', '#b5a37c');
    rect(c, 373, y - 7, 57, 16, '#34464b');
    for (let k = 0; k < 8; k++) rect(c, 376 + k * 6, y + 5, 3, 2, '#8e8d71');
  }
  return world;
}
function diePayload(c, x, y, value, computed) {
  const edge = computed ? silicon.gold : silicon.cold;
  rect(c, x - 18, y - 2, 15, 5, computed ? '#856f4e' : '#447e79');
  rect(c, x - 12, y - 4, 7, 9, computed ? '#b29662' : '#679e92');
  block(c, x - 7, y - 7, 15, 15, '#243c4b', edge);
  rect(c, x - 5, y - 5, 11, 11, computed ? '#7b694d' : '#3e716e');
  text(c, String(value), x - 1, y - 2, theme.paper);
}
function gpuDispatch(c, motion, travel, time) {
  const launches = motion.named('packet-launch');
  const fired = launches.filter((hit) => hit.frame <= motion.frame);
  if (!fired.length) {
    gpuGrid(c, time, travel, motion);
    return;
  }
  let world = dieWorlds.get(c);
  if (!world) {
    world = { base: makeDieWorld(), live: createCanvas(460, 186) };
    dieWorlds.set(c, world);
  }
  const shot = Math.min(3, fired.length - 1);
  const age = motion.frame - fired.at(-1).frame;
  const span = launches[shot + 1] ? launches[shot + 1].frame - fired.at(-1).frame : motion.trackEndFrame ? motion.trackEndFrame - fired.at(-1).frame : 29;
  const t = clamp(age / Math.max(3, span));
  // A slightly eased tracking move. Each cut maintains left-to-right screen direction.
  const move = 0.5 * t + 0.5 * ease(t);
  const from = [32, 128, 231, 316],
    to = [128, 231, 316, 404];
  const packetX = from[shot] + move * (to[shot] - from[shot]);
  const ctx = world.live.getContext('2d');
  ctx.drawImage(world.base, 0, 0);
  for (let row = 0; row < 4; row++) {
    const y = 37 + row * 35,
      calculated = motion.trackEndFrame ? shot >= 2 : packetX >= 221;
    diePayload(ctx, packetX, y, calculated ? 2 * (row + 1) + 1 : row + 1, calculated);
    if (packetX >= 388) text(ctx, String(2 * (row + 1) + 1), 408, y - 3, silicon.gold);
  }
  // At first we see the joint die, then a higher magnification of one lane and its ALU.
  // The last cut physically pulls away, revealing three concurrent packets below it.
  const widths = [132, 101, 88, 190];
  const width = widths[shot] + (shot === 3 ? 22 * move : 0),
    height = (width * H) / W;
  const cx = clamp(packetX + 0.06 * width, width / 2, 460 - width / 2);
  const cy = [48, 40, 40, 91][shot];
  c.save();
  c.imageSmoothingEnabled = false;
  c.drawImage(
    world.live,
    Math.round(cx - width / 2),
    Math.round(clamp(cy - height / 2, 0, Math.max(0, 186 - height))),
    Math.round(width),
    Math.min(186, Math.round(height)),
    0,
    4,
    W,
    H - 8
  );
  c.restore();
  // Fixed plate captions are held clear of the tracked part as the die moves underneath them.
  const labels = ['FOLLOW ONE INPUT', 'INSIDE ONE LANE', 'AFTER 2X+1', 'FOUR LANES'];
  const label = labels[shot];
  rect(c, 4, 7, label.length * 4 + 7, 11, '#172e40');
  text(c, label, 8, 10, shot < 2 ? silicon.cold : silicon.gold);
}
function gpuLanes(c, stage, p, motion) {
  plate(c, '#20373a', '#314c4c');
  text(c, 'INPUT', 7, 10, silicon.cold);
  text(c, 'OUTPUT', 7, 133, silicon.gold);
  const inputs = [1, 2, 3, 4];
  const xs = [32, 64, 96, 128];
  const computeFrame = motion?.named(['compute', 'lane-ignite'])[0]?.frame;
  const inputTravel =
    stage !== 2
      ? 1
      : motion && Number.isFinite(computeFrame)
        ? ease((motion.frame - computeFrame + 8) / 8)
        : ease((p - 0.12) / 0.54);
  for (let i = 0; i < 4; i++) {
    const x = xs[i],
      v = inputs[i],
      out = 2 * v + 1;
    const indexedWrites = motion?.named('output-write').length > 1;
    const write = motion?.named('output-write', indexedWrites ? i : undefined)[0];
    const outputTravel =
      stage !== 3 ? 0 : write ? clamp((motion.frame - write.frame + 4) / 4) : ease((p - 0.15) / 0.6);
    const hit =
      stage === 3
        ? motion?.flash('output-write', indexedWrites ? i : undefined, 5) || 0
        : motion?.flash(['compute', 'lane-ignite'], undefined, 5) || 0;
    trace(
      c,
      [
        [x, 36],
        [x, 62]
      ],
      '#6b8a86'
    );
    trace(
      c,
      [
        [x, 81],
        [x, 111]
      ],
      '#6b8a86'
    );
    block(c, x - 6, 22, 13, 13, '#25484d', '#74a59b');
    text(c, v, x - 1, 26, silicon.silver);
    const active =
      stage === 2
        ? motion?.named('lane-ignite').length
          ? !!motion.latest('lane-ignite')
          : inputTravel > 0.65
        : outputTravel < 0.45;
    if (motion && hit > 0.2) {
      rect(c, x - 15, 58, 31, 27, '#357f77');
      for (const side of [-1, 1]) rect(c, x + side * 14 - 1, 65, 2, 12, silicon.gold);
    }
    block(
      c,
      x - 13,
      61,
      27,
      21,
      hit > 0.55 ? '#b7efcf' : active ? '#4d8276' : '#35545b',
      active ? silicon.cold : '#6e8e89'
    );
    text(c, '2X+1', x - 7, 69, hit > 0.55 ? '#243e43' : active ? '#e8f4d6' : '#b5cebd');
    block(c, x - 7, 112, 15, 13, '#344b4b', outputTravel > 0.94 ? silicon.gold : '#58756f');
    if (outputTravel > 0.94) {
      if (motion) rect(c, x - 5, 114, 11, 9, '#706149');
      text(c, out, x - 1, 116, silicon.gold);
    }
    if (stage === 2 && inputTravel < 0.97)
      packet(
        c,
        [
          [x, 39],
          [x, 59]
        ],
        inputTravel,
        silicon.cold,
        String(v)
      );
    if (stage === 3 && outputTravel > 0.04 && outputTravel < 0.95)
      packet(
        c,
        [
          [x, 84],
          [x, 109]
        ],
        outputTravel,
        silicon.gold,
        String(out)
      );
  }
}
function cpuPackage(c, p, motion) {
  plate(c, '#29353d', '#3c4a51');
  boardTraces(c);
  block(c, 39, 30, 82, 82, '#39665f', '#92b39c');
  for (let i = 0; i < 13; i++) {
    const n = 44 + i * 6;
    rect(c, n, 27, 3, 3, silicon.gold);
    rect(c, n, 111, 3, 3, silicon.gold);
    rect(c, 36, n - 14, 3, 3, silicon.gold);
    rect(c, 121, n - 14, 3, 3, silicon.gold);
  }
  for (const y of [37, 99]) for (let x = 48; x < 117; x += 7) block(c, x, y, 4, 4, '#ac9471', '#d2bf8b');
  block(c, 50, 44, 60, 51, '#284846', '#a48b69');
  dieBlocks(c, 54, 49, 52, 40);
  const lift = motion ? motion.travel('cooler-lift', undefined, 25, 13) : ease((p - 0.17) / 0.54);
  c.save();
  c.globalAlpha = motion ? 1 : 1 - lift;
  if (motion) c.translate(Math.round(lift * 43), -Math.round(lift * 23));
  const y = 39 - 24 * lift;
  block(c, 47, y, 66, 63, '#9eafb3', '#d8dcd4');
  rect(c, 49, y + 3, 62, 3, '#bac7c5');
  text(c, 'CPU', 74, y + 29, '#52656c');
  if (motion) {
    const release = motion.travel('cooler-unlatch', undefined, 9, 5);
    rect(c, 43 - Math.round(release * 6), y + 19, 4, 20, silicon.gold);
    rect(c, 113 + Math.round(release * 6), y + 19, 4, 20, silicon.gold);
  }
  c.restore();
  if (lift > 0.55) leader(c, 'ONE CORE', 7, 13, 67, 59, silicon.gold);
  annotation(c, 'PROCESSOR PACKAGE', 47, 129, silicon.silver);
}
function cpuPath(c, stage, p) {
  plate(c, '#29353d', '#3c4a51');
  const copper = theme.copper,
    cream = theme.paper,
    ice = silicon.cold,
    muted = '#6e8992';
  const fetchPath = [
    [74, 31],
    [103, 31]
  ];
  const control = [
    [127, 49],
    [127, 60],
    [120, 60],
    [120, 72]
  ];
  const aWire = [
    [66, 83],
    [78, 83],
    [85, 76],
    [97, 76],
    [102, 79]
  ];
  const bWire = [
    [66, 99],
    [83, 99],
    [93, 89],
    [100, 89],
    [107, 85]
  ];
  const writePath = [
    [132, 99],
    [132, 114],
    [123, 123],
    [77, 123],
    [71, 117],
    [65, 117]
  ];
  for (const seg of [fetchPath, control, aWire, bWire, writePath]) trace(c, seg, '#688184');
  block(c, 5, 15, 70, 33, '#364a5b', stage === 1 ? copper : muted);
  text(c, 'I-CACHE', 10, 20, cream);
  rect(c, 9, 31, 62, 11, '#253644');
  text(c, 'ADD R3 R1 R2', 12, 34, copper);
  block(c, 102, 15, 52, 34, '#4c5052', stage === 2 ? copper : muted);
  text(c, 'DECODER', 109, 24, cream);
  for (let i = 0; i < 6; i++) rect(c, 111 + i * 5, 36, 3, 4, i % 2 ? '#c29773' : muted);
  block(c, 5, 59, 61, 69, '#324754', muted);
  text(c, 'REGISTERS', 11, 64, cream);
  const written = stage === 3 && p > 0.77;
  for (const [row, val] of [
    [0, '2'],
    [1, '3'],
    [2, written ? '5' : '-']
  ]) {
    const y = 75 + row * 16,
      lit = (stage === 2 && row < 2) || (row === 2 && written);
    rect(c, 10, y, 51, 13, lit ? '#42645e' : '#273b48');
    text(c, 'R' + (row + 1), 14, y + 4, lit ? ice : silicon.silver);
    text(c, val, 52, y + 4, lit ? ice : cream);
  }
  const alu = [
    [96, 71],
    [111, 71],
    [119, 79],
    [127, 71],
    [150, 71],
    [142, 99],
    [117, 99]
  ];
  polygon(c, alu, stage === 3 ? '#a46c50' : '#667580');
  for (let i = 0; i < alu.length; i++)
    line(c, ...alu[i], ...alu[(i + 1) % alu.length], stage === 3 ? copper : silicon.metal);
  text(c, 'ALU', 121, 86, cream);
  if (stage === 1) {
    const phase = ease((p - 0.1) / 0.68);
    packet(c, fetchPath, phase, copper);
    if (phase > 0.7) text(c, 'ADD', 116, 55, copper);
  } else if (stage === 2) {
    const ctrl = ease(p / 0.4),
      args = ease((p - 0.33) / 0.55);
    packet(c, control, ctrl, copper);
    packet(c, aWire, args, ice, '2');
    packet(c, bWire, args, ice, '3');
  } else {
    const out = ease((p - 0.22) / 0.55);
    text(c, '2+3=5', 111, 58, copper);
    if (!written) packet(c, writePath, out, copper, '5');
  }
  annotation(c, 'ONE ADD INSTRUCTION', 41, 136, muted);
}

// Close-ups selected by the mapped beat. Blocks represent the example's logical path,
// independently of a particular vendor's die floorplan or binary instruction encoding.
function gpuMemory(c, p, motion) {
  plate(c, '#20373a', '#314c4c');
  block(c, 8, 30, 49, 85, '#31534f', '#92ac9b');
  text(c, 'MEMORY', 20, 36, silicon.silver);
  block(c, 103, 30, 49, 85, '#33505b', '#83a79f');
  text(c, 'INPUTS', 116, 36, silicon.silver);
  for (let i = 0; i < 4; i++) {
    const launches = motion?.named('packet-launch') || [];
    const indexed = launches.length > 1;
    const cueIndex = indexed ? Math.min(i, launches.length - 1) : undefined;
    const t = launches.length ? motion.travel('packet-launch', cueIndex, 21, 9) : ease((p - i * 0.08) / 0.55);
    const hit = launches.length && motion.flash('packet-launch', cueIndex) > 0.4;
    const y = 54 + i * 14,
      x0 = 52,
      x1 = 105,
      done = motion ? t >= 0.98 : p > 0.25 + 0.11 * i;
    rect(c, 15, y - 3, 35, 9, '#243b40');
    text(c, i + 1, 30, y - 1, silicon.cold);
    trace(
      c,
      [
        [x0, y],
        [x1, y]
      ],
      '#74978f'
    );
    rect(c, 110, y - 3, 35, 9, '#263a42');
    if (done) text(c, i + 1, 126, y - 1, silicon.gold);
    if (hit) {
      rect(c, 47, y - 3, 5, 7, silicon.cold);
      line(c, 44, y - 7, 49, y - 4, silicon.silver);
      line(c, 44, y + 7, 49, y + 4, silicon.silver);
    }
    if (motion && t > 0 && t < 0.98) {
      const xx = 58 + t * (x1 - 5 - 58);
      rect(c, xx - 9, y - 1, 7, 3, '#468780');
    }
    if (t < 0.98)
      packet(
        c,
        [
          [x0 + 6, y],
          [x1 - 5, y]
        ],
        t,
        silicon.cold,
        String(i + 1)
      );
  }
}
function gpuSingleLane(c, p, motion) {
  plate(c, '#20373a', '#314c4c');
  annotation(c, 'ONE EXAMPLE LANE', 46, 17, silicon.silver);
  const nodes = [
    [22, 'INPUT', '2'],
    [62, 'DOUBLE', '4'],
    [106, 'ADD 1', '5'],
    [142, 'OUT', '5']
  ];
  const compute = motion?.named('compute')[0];
  const load = motion?.named('lane-ignite')[0];
  if (load && compute) {
    if (motion.frame < load.frame) p = 0;
    else if (motion.frame < compute.frame)
      p = 0.23 + 0.4 * ease((motion.frame - load.frame) / (compute.frame - load.frame));
    else p = 0.7 + 0.3 * motion.travel('compute', undefined, 12, 6);
  }
  for (const [i, [x, label, value]] of nodes.entries()) {
    const active = p >= i * 0.23;
    text(c, label, x - label.length * 2, 49, silicon.silver);
    block(c, x - 12, 64, 25, 21, active ? '#476d62' : '#314a4f', active ? silicon.cold : silicon.steel);
    if (active) text(c, value, x - 1, 72, theme.paper);
    if (i < nodes.length - 1) {
      const nextX = nodes[i + 1][0],
        track = [
          [x + 13, 74],
          [nextX - 13, 74]
        ];
      trace(c, track, '#79958b');
      if (p >= i * 0.23 && p < (i + 1) * 0.23) packet(c, track, (p - i * 0.23) / 0.23, silicon.gold);
    }
  }
  text(c, '2 X 2 + 1 = 5', 55, 107, silicon.gold);
}
function gpuPixels(c, p, motion) {
  plate(c, '#20373a', '#314c4c');
  text(c, 'INPUT PIXELS', 20, 28, silicon.silver);
  text(c, 'OUTPUT PIXELS', 95, 28, silicon.silver);
  const reveals = motion?.named(['output-write', 'pixel-reveal', 'result-reveal']) || [];
  for (const [j, base] of [20, 94].entries()) {
    block(c, base, 46, 48, 48, '#203638', '#87a998');
    for (let k = 0; k < 4; k++) {
      const v = j ? 2 * (k + 1) + 1 : k + 1;
      const written = reveals.length > 1 ? reveals.find((cue) => cue.index === k) : reveals[0];
      const age = written ? motion.frame - written.frame : -1;
      const lit = !j || (reveals.length ? age >= 0 : p > (k % 2) * 0.07 + 0.22);
      const light = Math.round(36 + v * 19);
      const color = 'rgb(' + light + ',' + Math.min(255, light + 7) + ',' + Math.min(255, light + 4) + ')';
      const x = base + 3 + (k % 2) * 22,
        y = 49 + Math.floor(k / 2) * 22;
      rect(c, x, y, 20, 20, lit ? color : '#293940');
      if (j && age >= 0 && age < 4) {
        line(c, x, y, x + 19, y, silicon.gold, 2);
        line(c, x, y, x, y + 18, silicon.gold, 2);
      }
      if (lit) text(c, v, x + 8, y + 7, light > 120 ? '#223537' : theme.paper);
    }
  }
  arrow(c, 73, 71, 88, 71, silicon.gold);
  text(c, '2X+1', 73, 84, silicon.gold);
  annotation(c, 'TOY BRIGHTNESS LEVELS', 38, 119, silicon.silver);
}

function pixelPicture(c, progress) {
  // Four source brightness levels, each transformed by 2x+1. The large example
  // repeats the same per-pixel operation over a recognizable four-tone landscape.
  const input = ['#182b39', '#344852', '#45575a', '#657168'];
  const output = ['#253841', '#637779', '#a1b7aa', '#e3e7c3'];
  const x0 = 13,
    y0 = 33,
    cell = 4,
    nx = 33,
    ny = 19;
  block(c, x0 - 3, y0 - 3, nx * cell + 6, ny * cell + 6, '#243f47', silicon.metal);
  const edge = Math.ceil(progress * (nx + 5));
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const far = y >= 11 - Math.max(0, 8 - Math.abs(x - 9)) * 0.7;
      const near = y >= 17 - Math.max(0, 12 - Math.abs(x - 24)) * 0.85;
      const sun = (x - 24) ** 2 + (y - 5) ** 2 <= 9;
      const v = near ? 0 : far ? 1 : sun ? 3 : 2;
      const advanced = x + Math.floor((ny - 1 - y) / 5) < edge;
      rect(c, x0 + x * cell, y0 + y * cell, cell, cell, (advanced ? output : input)[v]);
    }
  }
  annotation(c, 'SAME RULE / EVERY PIXEL', 35, 124, silicon.silver);
}
function cpuDecode(c, p) {
  plate(c, '#29353d', '#3c4a51');
  block(c, 17, 31, 126, 32, '#3b4c57', '#96a6a8');
  annotation(c, 'LOGICAL INSTRUCTION FIELDS', 28, 16, silicon.silver);
  const fields = [
    ['ADD', 'OP'],
    ['R3', 'DEST'],
    ['R1', 'READ'],
    ['R2', 'READ']
  ];
  for (const [i, [value, meaning]] of fields.entries()) {
    const x = 24 + i * 30,
      active = p >= i * 0.15;
    block(c, x, 39, 24, 16, active ? '#625142' : '#344853', active ? theme.copper : silicon.steel);
    text(c, value, x + 12 - value.length * 2, 45, theme.paper);
    trace(
      c,
      [
        [x + 12, 64],
        [x + 12, 81]
      ],
      '#718586'
    );
    if (active) {
      packet(
        c,
        [
          [x + 12, 65],
          [x + 12, 80]
        ],
        ease((p - i * 0.15) / 0.3),
        theme.copper
      );
      text(c, meaning, x + 12 - meaning.length * 2, 88, silicon.cold);
    }
  }
  annotation(c, 'CONTROL AND OPERANDS', 41, 119, silicon.silver);
}
function cpuAlu(c, p, write) {
  plate(c, '#29353d', '#3c4a51');
  const inputs = [
    [
      [18, 37],
      [57, 37],
      [68, 52],
      [73, 52]
    ],
    [
      [18, 78],
      [51, 78],
      [61, 64],
      [73, 64]
    ]
  ];
  for (const [i, path] of inputs.entries()) {
    block(c, 6, 23 + i * 41, 24, 12, '#344b4e', silicon.metal);
    text(c, 'R' + (i + 1), 13, 27 + i * 41, silicon.silver);
    trace(c, path, silicon.steel);
    packet(c, path, write ? 1 : ease(p / 0.58), silicon.cold, String(i + 2));
  }
  const alu = [
    [69, 39],
    [80, 39],
    [86, 47],
    [94, 39],
    [113, 39],
    [106, 77],
    [80, 77]
  ];
  polygon(c, alu, '#7e5c48');
  for (let i = 0; i < alu.length; i++) line(c, ...alu[i], ...alu[(i + 1) % alu.length], theme.copper);
  text(c, 'ALU', 86, 55, theme.paper);
  text(c, 'ADD', 86, 64, theme.bright);
  const route = [
    [94, 77],
    [94, 96],
    [106, 107],
    [128, 107]
  ];
  trace(c, route, silicon.steel);
  block(c, 126, 96, 28, 24, '#344b4e', silicon.metal);
  text(c, 'R3', 134, 100, silicon.silver);
  const out = write ? ease((p - 0.08) / 0.53) : ease((p - 0.65) / 0.42);
  if (out > 0.98) text(c, '5', 138, 111, theme.bright);
  else if (out > 0) packet(c, route, out, theme.copper, '5');
  text(c, '2 + 3 = 5', 16, 115, theme.bright);
}
function cpuNext(c, p) {
  plate(c, '#29353d', '#3c4a51');
  block(c, 12, 41, 47, 54, '#355358', silicon.metal);
  text(c, 'REGISTER', 20, 48, silicon.silver);
  text(c, 'R3', 32, 63, theme.paper);
  text(c, '5', 34, 78, theme.bright);
  block(c, 106, 41, 43, 54, '#534e46', silicon.metal);
  text(c, 'NEXT', 119, 53, silicon.silver);
  text(c, 'READ', 119, 65, theme.paper);
  const path = [
    [59, 76],
    [76, 76],
    [88, 64],
    [105, 64]
  ];
  trace(c, path, silicon.steel);
  packet(c, path, ease((p - 0.1) / 0.65), silicon.cold, '5');
}
const gpuViews = {
  package: (c, p, t) => gpuCard(c, Math.min(0.16, p * 0.16), t),
  cutaway: (c, p, t) => gpuCard(c, 0.14 + 0.86 * p, t),
  memory: (c, p) => gpuMemory(c, p),
  dispatch: (c, p, t) => gpuGrid(c, t, p),
  'one-lane': (c, p) => gpuSingleLane(c, p),
  lanes: (c, p) => gpuLanes(c, 2, p),
  outputs: (c, p) => gpuLanes(c, 3, p),
  payoff: (c, p) => gpuPixels(c, p)
};
const cpuViews = {
  package: (c, p) => cpuPackage(c, Math.min(0.16, p * 0.16)),
  cutaway: (c, p) => cpuPackage(c, 0.14 + 0.86 * p),
  fetch: (c, p) => cpuPath(c, 1, p),
  decode: cpuDecode,
  registers: (c, p) => cpuPath(c, 2, p),
  alu: (c, p) => cpuAlu(c, p, false),
  writeback: (c, p) => cpuAlu(c, p, true),
  payoff: cpuNext
};

function general(c, scene, local, p, drawMark) {
  const bg = scene.color || '#253542';
  rect(c, 0, 0, W, H, bg);
  const boxes = [];
  const joint = local * 1.2;
  c.save();
  c.translate(9, 11);
  for (const m of scene.marks) {
    const a = m.travel || 0,
      t = ease(p),
      wave = Math.sin(joint);
    const x = m.x * 1.42 + (m.motion === 'slide-x' ? a * t : 0),
      y = m.y * 1.22 + (m.motion === 'slide-y' ? a * t : 0);
    c.save();
    c.translate(Math.round(x), Math.round(y));
    const rotation = (m.rotation || 0) + (m.motion === 'rotate' ? a * p : 0);
    c.rotate((rotation * Math.PI) / 180);
    const scale = m.motion === 'pulse' ? 1 + 0.12 * wave : 1;
    drawMark(c, m, m.w * 1.42 * scale, m.h * 1.22 * scale);
    c.restore();
    if (m.label && boxes.length < 2) boxes.push({ label: m.label, x: x + 9, y: y + 11 });
  }
  c.restore();
  boxes.forEach((box, i) => {
    const label = box.label
      .toUpperCase()
      .replace(/[^A-Z0-9 .+-]/g, '')
      .slice(0, 12);
    if (label)
      leader(
        c,
        label,
        i ? W - label.length * 4 - 4 : 5,
        i ? H - 11 : 5,
        clamp(box.x, 8, W - 8),
        clamp(box.y, 15, H - 15),
        theme.paper,
        !!i
      );
  });
}
export const pixelBackground = (diagram) => (diagram === 'gradient-descent' ? '#1d2030' : '#17262d');
export function scorePlateBackground(scene) {
  const v = scene.presentation?.view;
  if (v === 'package') return '#0b1632';
  if (['cutaway', 'memory', 'fetch'].includes(v)) return '#102042';
  if (['payoff', 'outputs', 'writeback'].includes(v)) return '#102f47';
  return '#0d2941';
}
export function createPixelPlate(plan, drawMark) {
  plan = prepareGpuSequence(plan);
  const plateCanvas = createCanvas(W, H),
    ctx = plateCanvas.getContext('2d');
  const choreography = plan.visualMode === 'pixel-score' ? createPixelMotion(plan) : null;
  const pictureTiming = createPictureTiming(plan);
  const starts = [];
  let elapsed = 0;
  for (const s of plan.scenes) {
    starts.push(elapsed);
    elapsed += s.duration || 0;
  }
  return (output, scene, index, progress, local, time, frame, sourceTime = starts[index] + local) => {
    const view = plan.gpuSequence ? plan.scenes[index].presentation : scene.presentation;
    // Physical close-ups may crop the casing. Numeric operands in a logic diagram must remain in frame.
    const timing = pictureTiming?.(index, sourceTime - starts[index]);
    if (timing) {
      progress = timing.progress;
      time = timing.pumpTime ?? timing.time;
    }
    const physical = ['package', 'cutaway'].includes(view?.view) || plan.diagram === 'peristaltic-pump';
    const zoom = frame ? Math.min(frame.zoom, physical ? 1.42 : 1.025) : 1;
    const viewport = {
      w: W / zoom,
      h: H / zoom,
      left: (W - W / zoom) * (frame?.focusX || 0),
      top: (H - H / zoom) * (frame?.focusY || 0)
    };
    const stage = view
      ? ['exterior', 'structure', 'operation', 'result'].indexOf(view.phase)
      : Math.round((index * 3) / Math.max(1, plan.scenes.length - 1));
    const p = view ? view.progressStart + (view.progressEnd - view.progressStart) * progress : progress;
    if (view)
      mappedDrawing.set(ctx, {
        showLabels:
          (view.labels === 'parts' || view.labels === 'parts-and-caption') && progress >= view.labelDelay,
        viewport,
        background: choreography ? scorePlateBackground(scene) : scene.color,
        backdrop: view.backdrop
      });
    else mappedDrawing.delete(ctx);
    const motion = choreography?.(index, sourceTime);
    const specialView =
      plan.diagram === 'gpu-parallel-lanes'
        ? gpuViews[view?.view]
        : plan.diagram === 'cpu-instruction'
          ? cpuViews[view?.view]
          : null;
    if (motion && plan.diagram === 'gpu-parallel-lanes' && specialView) {
      const pose = view.view;
      if (pose === 'package' || pose === 'cutaway') gpuCard(ctx, p, sourceTime, motion);
      else if (pose === 'memory') gpuMemory(ctx, p, motion);
      else if (pose === 'dispatch') gpuDispatch(ctx, motion, progress, sourceTime);
      else if (pose === 'one-lane') gpuSingleLane(ctx, p, motion);
      else if (pose === 'lanes' || pose === 'outputs') gpuLanes(ctx, pose === 'lanes' ? 2 : 3, p, motion);
      else if (pose === 'payoff') {
        if (plan.gpuSequence?.combinedPayoff === index) gpuLanes(ctx, 3, p, motion);
        else gpuPixels(ctx, p, motion);
        const reveal = motion.named(['pixel-reveal', 'result-reveal']).at(-1);
        const age = reveal ? motion.frame - reveal.frame : -1;
        // First register the four values. Then apply the same mapping across the complete sprite.
        if (age >= 0) {
          plate(ctx, '#20373a', '#314c4c');
          pixelPicture(ctx, Math.min(1, (age + 1) / 7));
        }
      }
    } else if (motion && plan.diagram === 'cpu-instruction' && specialView) {
      if (view.view === 'package' || view.view === 'cutaway') cpuPackage(ctx, p, motion);
      else {
        const events = motion.cues;
        const passed = events.filter((cue) => cue.frame <= motion.frame);
        const latest = passed.at(-1);
        const progress = latest
          ? Math.min(
              1,
              (passed.length - 1 + motion.travel(latest.event, latest.index, 10, 4)) / events.length
            )
          : 0;
        specialView(ctx, events.length ? progress : p, time);
      }
    } else if (specialView) specialView(ctx, p, time);
    else if (plan.diagram === 'peristaltic-pump') pump(ctx, time, stage);
    else if (plan.diagram === 'gradient-descent') gradient(ctx, stage, p);
    else if (plan.diagram === 'gpu-parallel-lanes') {
      if (stage === 0) gpuCard(ctx, p, time);
      else if (stage === 1) gpuGrid(ctx, time, p);
      else gpuLanes(ctx, stage, p);
    } else if (plan.diagram === 'cpu-instruction') {
      if (stage === 0) cpuPackage(ctx, p);
      else cpuPath(ctx, stage, p);
    } else general(ctx, scene, timing?.local ?? local, p, drawMark);
    output.save();
    emphasizePicture(output, timing?.accent, frame ? frame.x + frame.width / 2 : 360, frame ? frame.y + frame.width * H / W / 2 : 588);
    output.imageSmoothingEnabled = false;
    if (frame) {
      output.drawImage(
        plateCanvas,
        viewport.left,
        viewport.top,
        viewport.w,
        viewport.h,
        frame.x,
        frame.y,
        frame.width,
        (H * frame.width) / W
      );
    } else output.drawImage(plateCanvas, 40, 292, W * 4, H * 4);
    output.restore();
  };
}
