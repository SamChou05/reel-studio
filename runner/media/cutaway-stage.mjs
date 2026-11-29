import { createCanvas } from '@napi-rs/canvas';

const W = 720,
  H = 1280,
  S = 560,
  TAU = 2 * Math.PI;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => {
  const v = clamp(t);
  return v * v * (3 - 2 * v);
};
const colors = {
  navy: '#121728',
  ink: '#161824',
  gold: '#e9a549',
  light: '#f9e7be',
  teal: '#8be8dc',
  hot: '#ffb861',
  red: '#913e32'
};
const face = 'Barlow, Arial, sans-serif';
const serif = 'Georgia, DejaVu Serif, Barlow, serif';
function surface(w = S, h = S) {
  const canvas = createCanvas(w, h);
  return { canvas, ctx: canvas.getContext('2d') };
}
function polygon(c, points, fill, stroke, width = 1) {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke();
  }
}
function path(c, points, color, width = 1) {
  c.beginPath();
  for (const [i, [x, y]] of points.entries()) {
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  }
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.stroke();
}
function glowing(c, x, y, r, color, alpha = 1) {
  c.save();
  c.globalAlpha *= alpha;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(18,25,37,0)');
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
  c.restore();
}
function spectralPoint(c, x, y, r, color, alpha = 1) {
  c.save();
  c.globalCompositeOperation = 'screen';
  glowing(c, x, y, r, color, alpha * 0.7);
  c.globalAlpha *= alpha;
  c.fillStyle = '#fff1ca';
  c.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
  c.restore();
}
function makeBackdrop(im) {
  const z = surface(180, 320),
    c = z.ctx;
  if (im) {
    c.filter = 'blur(9px)';
    c.drawImage(im, -86, -16, 355, 355);
    c.filter = 'none';
  } else {
    c.fillStyle = colors.navy;
    c.fillRect(0, 0, 180, 320);
  }
  const wash = c.createLinearGradient(0, 0, 0, 320);
  wash.addColorStop(0, 'rgba(10,13,29,.77)');
  wash.addColorStop(0.5, 'rgba(12,15,34,.53)');
  wash.addColorStop(1, 'rgba(11,16,28,.90)');
  c.fillStyle = wash;
  c.fillRect(0, 0, 180, 320);
  return z.canvas;
}
function sortLayers(image) {
  // The confirmed GPU cutaway has three separated diagonal islands: shroud, cooler and board.
  // Their dark purple stage is kept behind the islands so lifting a layer never leaves a copy.
  const source = surface();
  source.ctx.drawImage(image, 0, 0, S, S);
  const rgba = source.ctx.getImageData(0, 0, S, S);
  const layers = [surface(), surface(), surface()];
  const out = layers.map((l) => l.ctx.createImageData(S, S));
  // These contours were traced on our own generated 627px GPU cutaway. The opaque
  // metal and heatsink overlap, so horizontal bands would visibly sever the copper pipes.
  const shroud = [
    [7, 98],
    [29, 87],
    [53, 71],
    [133, 58],
    [235, 41],
    [328, 23],
    [427, 9],
    [539, -4],
    [600, -3],
    [628, 55],
    [624, 91],
    [616, 147],
    [606, 136],
    [558, 145],
    [522, 154],
    [503, 173],
    [478, 174],
    [468, 165],
    [420, 174],
    [403, 184],
    [320, 195],
    [288, 202],
    [274, 213],
    [247, 218],
    [229, 230],
    [202, 227],
    [192, 231],
    [183, 225],
    [159, 238],
    [70, 251],
    [53, 247],
    [43, 217],
    [24, 181],
    [13, 173],
    [8, 175]
  ];
  const board = [
    [0, 380],
    [15, 376],
    [17, 359],
    [54, 353],
    [58, 368],
    [93, 369],
    [101, 360],
    [150, 351],
    [155, 371],
    [306, 339],
    [409, 314],
    [535, 290],
    [578, 289],
    [581, 275],
    [606, 269],
    [631, 296],
    [631, 630],
    [-5, 630]
  ];
  const masks = [shroud, board].map((points) => {
    const bit = surface();
    polygon(
      bit.ctx,
      points.map(([x, y]) => [(x * S) / 627, (y * S) / 627]),
      '#fff'
    );
    return bit.ctx.getImageData(0, 0, S, S).data;
  });
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const k = (y * S + x) * 4,
        r = rgba.data[k],
        g = rgba.data[k + 1],
        b = rgba.data[k + 2];
      const group = masks[0][k + 3] > 100 ? 0 : masks[1][k + 3] > 100 ? 2 : 1;
      const bright = Math.max(r, g, b);
      const matte = group === 1 ? clamp(Math.max((bright - 52) / 49, (g - b + 5) / 27)) : 1;
      if (!matte) continue;
      const a = out[group].data;
      a[k] = r;
      a[k + 1] = g;
      a[k + 2] = b;
      a[k + 3] = Math.round(255 * matte);
    }
  layers.forEach((l, i) => l.ctx.putImageData(out[i], 0, 0));
  return layers.map((l) => l.canvas);
}
function ellipseFan(c, im, f, theta) {
  if (!f.rx || !f.ry) return;
  const x = f.x * S,
    y = f.y * S,
    rx = f.rx * S,
    ry = f.ry * S;
  c.save();
  c.translate(x, y);
  c.rotate(f.tilt || 0);
  c.scale(rx, ry);
  c.beginPath();
  c.arc(0, 0, 1, 0, TAU);
  c.clip();
  c.rotate(theta);
  c.drawImage(
    im,
    (f.x - f.rx) * im.width,
    (f.y - f.ry) * im.height,
    2 * f.rx * im.width,
    2 * f.ry * im.height,
    -1,
    -1,
    2,
    2
  );
  c.restore();
  // Bearing and highlight stay fixed under the moving blades.
  c.save();
  c.beginPath();
  c.ellipse(x, y, rx * 0.29, ry * 0.29, f.tilt || 0, 0, TAU);
  c.clip();
  c.drawImage(im, 0, 0, S, S);
  c.restore();
}
function drawPulse(c, x, y, hue, progress, scale = 1) {
  c.save();
  c.globalCompositeOperation = 'screen';
  for (let i = 0; i < 5; i++) {
    const xx = x - i * 4 * scale,
      radius = (6 - i * 0.9) * scale;
    glowing(c, xx, y, radius, hue, progress * (1 - i / 6));
  }
  c.fillStyle = '#f7f4cd';
  c.globalAlpha = 0.94 * progress;
  c.fillRect(x - 2 * scale, y - scale, 4 * scale, 2 * scale);
  c.restore();
}
function label(c, word, x, y, accent = colors.teal, side = 0) {
  const fs = 13;
  c.save();
  c.font = '600 ' + fs + 'px ' + face;
  c.textBaseline = 'middle';
  const w = Math.ceil(c.measureText(word).width) + 15,
    h = 22;
  const xx = clamp(side ? x - w : x, 9, S - w - 9),
    yy = clamp(y, 7, S - h - 7);
  c.fillStyle = 'rgba(13,18,30,.9)';
  c.fillRect(xx, yy, w, h);
  c.fillStyle = accent;
  c.fillRect(xx, yy, 2, h);
  c.fillStyle = colors.light;
  c.fillText(word, xx + 8, yy + h / 2);
  c.restore();
  return { x: xx, y: yy, w, h };
}
function tag(c, word, at, place, accent) {
  const x = at.x * S,
    y = at.y * S;
  const box = label(c, word, place.x * S, place.y * S, accent, place.x > at.x ? 1 : 0);
  const right = box.x < x,
    xx = right ? box.x + box.w : box.x,
    yy = box.y + box.h / 2;
  path(
    c,
    [
      [x, y],
      [xx + (right ? 10 : -10), yy],
      [xx, yy]
    ],
    accent,
    1.2
  );
  spectralPoint(c, x, y, 7, accent);
}
function sheetSurface(art) {
  const map = new Map();
  for (const v of art?.plates || []) {
    if (!v?.image) continue;
    const a = v.anchors || {};
    map.set(v.role, {
      ...v,
      anchors: a,
      backdrop: makeBackdrop(v.image),
      layers:
        v.role === 'cutaway' &&
        a.layers &&
        art.key === '6ef60ea673c121978cb6d4e5e7142fdeb4732f3b54d660ad9388ec51418f37f6'
          ? sortLayers(v.image)
          : null
    });
  }
  return map;
}
const roleForView = {
  package: 'establish',
  cutaway: 'cutaway',
  memory: 'cutaway',
  fetch: 'cutaway',
  dispatch: 'mechanism',
  registers: 'mechanism',
  decode: 'mechanism',
  alu: 'mechanism',
  writeback: 'mechanism',
  'one-lane': 'mechanism',
  lanes: 'mechanism',
  outputs: 'mechanism',
  payoff: 'payoff'
};
function sceneRole(scene, i, total) {
  const pres = scene.presentation || {};
  return (
    roleForView[pres.view] ||
    { exterior: 'establish', structure: 'cutaway', operation: 'mechanism', result: 'payoff' }[
      pres.phase
    ] ||
    ['establish', 'cutaway', 'mechanism', 'payoff'][Math.round((3 * i) / Math.max(1, total - 1))]
  );
}
function referenceCamera(scene, role, p, time) {
  const v = scene.presentation || {},
    target = v.view;
  const focused =
    target === 'memory' || target === 'one-lane' || target === 'registers' || target === 'alu';
  let scale = role === 'establish' ? 1.15 : role === 'cutaway' ? 1.2 : role === 'mechanism' ? 1.08 : 1.12;
  if (v.framing === 'detail') scale += 0.13;
  if (focused) scale += 0.08;
  const travel = v.camera === 'move-in' ? 0.11 * p : 0.055 * p;
  // Camera travel is slow enough that the current remains readable against the circuit.
  const dir = v.camera === 'pan-right' ? 1 : v.camera === 'pan-left' ? -1 : 0;
  let fx = clamp(0.5 + ((v.focusX ?? 0.5) - 0.5) * 0.19 + dir * (p - 0.5) * 0.11, 0.36, 0.65);
  if (target === 'outputs') {
    fx = 0.57 + 0.035 * p;
    scale = 1.08;
  }
  if (target === 'one-lane') fx = 0.44 + 0.15 * p;
  if (target === 'memory') fx = 0.53 + 0.075 * p;
  let fy = target === 'memory' ? 0.63 : target === 'one-lane' ? 0.44 : role === 'payoff' ? 0.42 : 0.5;
  fy += v.focusY === undefined ? 0 : (v.focusY - 0.5) * 0.12;
  return {
    size: W * (scale + travel),
    fx,
    fy,
    dx: Math.sin(time * 0.41) * 7,
    dy: Math.cos(time * 0.37) * 5
  };
}
function stageBackdrop(c, art, t) {
  const sx = 17 + 8 * Math.sin(t * 0.12),
    sy = 22 + 8 * Math.cos(t * 0.1);
  c.drawImage(art, -sx, -sy, W + 55, H + 64);
  const g = c.createRadialGradient(W * 0.35, H * 0.45, 60, W * 0.35, H * 0.45, H * 0.72);
  g.addColorStop(0, 'rgba(27,31,51,0)');
  g.addColorStop(1, 'rgba(8,11,26,.47)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
}
function cutBox(c, x, y, w, h, fill, edge, slant = 6) {
  polygon(
    c,
    [
      [x + slant, y],
      [x + w, y],
      [x + w, y + h - slant],
      [x + w - slant, y + h],
      [x, y + h],
      [x, y + slant]
    ],
    fill,
    edge,
    1.7
  );
}
function hud(c, scene, p, index, total) {
  const marks = scene.presentation?.readouts || [];
  const left =
      marks.find((r) => r.corner?.endsWith('left') && p >= r.appear) || marks.find((r) => p >= r.appear),
    right = marks.find((r) => r !== left && p >= r.appear);
  if (!left && !right) return;
  // A continuous instrument strip lets the viewer read a change while the camera dives in.
  const y = 75,
    h = 41;
  c.save();
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  if (left) {
    c.font = 'bold 22px ' + face;
    const a = String(left.label || '').toUpperCase(),
      b = String(left.value || ''),
      w = clamp(c.measureText(b).width + 90, 119, 260);
    cutBox(c, 30, y, w, h, '#d99c48', '#392b29');
    c.fillStyle = colors.ink;
    c.font = '600 13px ' + face;
    c.fillText(a, 44, y + 10, w - 24);
    c.font = 'bold 22px ' + face;
    c.fillText(b, 44, y + 26, w - 24);
    if (w < 185)
      for (let i = 0; i < 11; i++) {
        const height = 6 + i * 0.9,
          active = (index + p) / total > i / 11;
        c.fillStyle = active ? colors.gold : '#53616b';
        c.fillRect(32 + w + 3 + i * 7, y + h - 8 - height, 4, height);
      }
  }
  if (right) {
    const label = String(right.label || '').toUpperCase(),
      val = String(right.value || '');
    c.font = 'bold 23px ' + face;
    const w = clamp(c.measureText(val).width + 85, 134, 267),
      x = W - 30 - w;
    cutBox(c, x, y, w, h, '#232a35', '#c29258');
    c.fillStyle = '#dfb36b';
    c.font = '600 13px ' + face;
    c.fillText(label, x + 9, y + 12, w - 18);
    c.fillStyle = '#b7f0d5';
    c.font = 'bold 22px ' + face;
    c.fillText(val, x + 9, y + 28, w - 18);
  }
  c.restore();
}
function lines(c, value, limit) {
  const result = [];
  let line = '';
  for (const word of String(value || '')
    .trim()
    .split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (line && c.measureText(next).width > limit) {
      result.push(line);
      line = word;
    } else line = next;
  }
  if (line) result.push(line);
  return result;
}
function sceneCaption(c, scene, p, editedTitle) {
  const v = scene.presentation || {};
  const show =
    editedTitle !== undefined ||
    ((v.labels === 'caption' || v.labels === 'parts-and-caption' || !scene.presentation) &&
      v.overlay !== 'none' &&
      p >= (v.labelDelay || 0));
  if (!show) return;
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const headline = (editedTitle ?? scene.headline) || '';
  const maxWidth = 610;
  let size = 53,
    rows;
  for (; size > 28; size -= 2) {
    c.font = 'bold ' + size + 'px ' + serif;
    rows = lines(c, headline, maxWidth - 50);
    if (rows.length <= 2) break;
  }
  const ww = clamp(Math.max(...rows.map((w) => c.measureText(w).width), 120) + 60, 195, maxWidth);
  const hh = rows.length * size * 0.98 + 22;
  const overlay = v.overlay || 'top',
    y = overlay === 'bottom' ? 980 : overlay === 'center' ? 205 : 150;
  let x = (W - ww) / 2;
  if (v.align === 'left') x = 38;
  else if (v.align === 'right') x = W - 38 - ww;
  cutBox(c, x + 3, y + 5, ww, hh, '#34241f', null, 8);
  cutBox(c, x, y, ww, hh, colors.light, '#4a342b', 7);
  c.fillStyle = '#d29753';
  c.fillRect(x + 10, y + 7, 4, hh - 14);
  c.strokeStyle = '#a77950';
  c.strokeRect(x + 20, y + 7, ww - 30, hh - 15);
  c.fillStyle = colors.ink;
  rows.forEach((v, i) => c.fillText(v, x + ww / 2 + 4, y + 13 + size * 0.48 + i * size * 0.98, ww - 50));
  const detail = String(scene.detail || '').trim();
  if (detail) {
    c.font = '600 25px ' + face;
    const copy = lines(c, detail, Math.min(624, Math.max(ww, 370)) - 26).slice(0, 2);
    const sw = clamp(Math.max(...copy.map((t) => c.measureText(t).width)) + 30, 160, 640),
      sh = copy.length * 26 + 8;
    const sx = clamp(x + ww / 2 - sw / 2, 28, W - 28 - sw),
      sy = y + hh + 7;
    cutBox(c, sx, sy, sw, sh, '#763c33', '#be8761', 3);
    c.fillStyle = '#fff1d4';
    copy.forEach((v, i) => c.fillText(v, sx + sw / 2, sy + 17 + i * 26, sw - 18));
  }
  c.restore();
}
function registeredPoint(point) {
  return point && [point.x, point.y].every((value) => Number.isFinite(value) && value >= 0 && value <= 1);
}

function animateRegisteredDetails(c, plate, scene, labels, time) {
  const anchors = plate.anchors || {};
  // Paths are supplied only when the illustrator can see a direction of travel on this plate.
  if (!anchors.lanes?.length) {
    for (const [index, route] of (anchors.paths || []).slice(0, 3).entries()) {
      if (!registeredPoint(route.from) || !registeredPoint(route.to)) continue;
      const dx = (route.to.x - route.from.x) * S;
      const dy = (route.to.y - route.from.y) * S;
      if (Math.hypot(dx, dy) < 15) continue;
      const position = (time * 0.51 * (scene.presentation?.motionRate || 1) + index * 0.25) % 1;
      const color = index % 2 ? colors.hot : colors.teal;
      c.save();
      c.translate(route.from.x * S, route.from.y * S);
      c.rotate(Math.atan2(dy, dx));
      drawPulse(c, Math.hypot(dx, dy) * position, 0, color, Math.sin(Math.PI * position), 1.15);
      c.restore();
    }
  }
  if (!labels) return;
  const existing = new Set();
  if (anchors.die) existing.add('DIE');
  if (anchors.memory) existing.add('MEMORY');
  if (anchors.register) existing.add('REGISTER');
  for (const [index, part] of (anchors.callouts || []).slice(0, 2).entries()) {
    const word = String(part.label || '').trim().toUpperCase().slice(0, 24);
    if (!word || existing.has(word) || !registeredPoint(part)) continue;
    existing.add(word);
    const place = {
      x: part.x < 0.5 ? Math.max(0.13, part.x - 0.23) : Math.min(0.86, part.x + 0.25),
      y: clamp(part.y + (index % 2 ? 0.11 : -0.12), 0.16, 0.82)
    };
    tag(c, word, part, place, index % 2 ? colors.hot : colors.teal);
  }
}

function knownMotion(c, plate, scene, p, t, kind) {
  const a = plate.anchors || {},
    v = scene.presentation?.view;
  const labels =
    ['parts', 'parts-and-caption'].includes(scene.presentation?.labels) &&
    p >= (scene.presentation?.labelDelay || 0);
  animateRegisteredDetails(c, plate, scene, labels, t);
  if (plate.role === 'establish' && a.fans?.length) {
    for (const f of a.fans)
      ellipseFan(c, plate.image, f, t * (scene.presentation?.motionRate || 1) * 1.65);
  }
  if (plate.role === 'cutaway') {
    if (plate.layers) {
      const shift = scene.presentation?.view === 'memory' ? 0.8 : smooth(p);
      for (const i of [2, 1, 0]) {
        const progress = (i - 1) * shift;
        c.drawImage(plate.layers[i], progress * -7, progress * 22);
      }
    }
    if (a.die) {
      spectralPoint(c, a.die.x * S, a.die.y * S, 11 + 3 * Math.sin(t * 2), colors.teal, 0.72);
    }
    if (labels && a.die) tag(c, 'DIE', a.die, { x: 0.16, y: 0.76 }, colors.teal);
    if (labels && a.memory && v === 'memory')
      tag(c, 'MEMORY', a.memory, { x: 0.91, y: 0.82 }, colors.hot);
  }
  if (plate.role === 'mechanism' && a.lanes?.length) {
    for (const [i, lane] of a.lanes.entries()) {
      const selected = v === 'one-lane' ? i === 1 : true;
      if (!selected) continue;
      const u = (t * 0.42 + i * 0.04) % 1,
        x = mix(lane.inX, lane.outX, u),
        y = lane.y;
      drawPulse(c, x * S, y * S, u < 0.5 ? colors.teal : colors.hot, 1, 1.8);
      if (u > 0.47 && u < 0.69) spectralPoint(c, lane.midX * S, y * S, 14, colors.hot, 0.48);
      if (['lanes', 'outputs', 'one-lane'].includes(v)) {
        // The payload changes at the compute block, then enters its own output pixel.
        c.save();
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = 'bold 16px ' + face;
        const value =
          u >= (lane.midX - lane.inX) / (lane.outX - lane.inX) ? String(2 * (i + 1) + 1) : String(i + 1);
        const xx = x * S,
          yy = y * S - 16;
        c.fillStyle = 'rgba(15,27,36,.9)';
        c.fillRect(xx - 8, yy - 9, 16, 18);
        c.fillStyle = u > 0.5 ? '#ffd080' : '#b3f4e0';
        c.fillText(value, xx, yy);
        if (v === 'outputs' && p > 0.3) {
          c.font = 'bold 22px ' + face;
          c.lineWidth = 3;
          c.strokeStyle = '#2a2530';
          c.strokeText(String(2 * (i + 1) + 1), lane.outX * S, lane.y * S);
          c.fillStyle = '#fff1ce';
          c.fillText(String(2 * (i + 1) + 1), lane.outX * S, lane.y * S);
        }
        c.restore();
      }
    }
    if (v === 'one-lane' && labels) label(c, '2 × 2 + 1 = 5', 0.13 * S, 0.42 * S, colors.teal);
  }
  if (plate.role === 'payoff' && a.display) {
    for (let i = 0; i < 4; i++) {
      const x = (a.display.x + ((i % 2) - 0.5) * 0.057) * S,
        y = (a.display.y + (Math.floor(i / 2) - 0.5) * 0.042) * S;
      spectralPoint(
        c,
        x,
        y,
        10 + 5 * Math.sin(t * 1.7 + i),
        [colors.teal, '#d6918b', colors.gold, '#8fc2ef'][i],
        0.52
      );
    }
  }
  // A restrained moving exposure glint follows metal edges, rather than covering letterforms.
  if (plate.role === 'cutaway' && labels && kind === 'cpu-instruction' && a.register)
    tag(c, 'REGISTER', a.register, { x: 0.83, y: 0.67 }, colors.teal);
}
function gainColor(hex, scale) {
  const rgb = [1, 3, 5].map((i) => clamp(Math.round(parseInt(hex.slice(i, i + 2), 16) * scale), 0, 255));
  return 'rgb(' + rgb.join(',') + ')';
}
function proceduralChip(c, plan, scene, p, t) {
  const gpu = plan.diagram === 'gpu-parallel-lanes',
    v = scene.presentation?.view || 'package';
  const physical = ['package', 'cutaway', 'memory'].includes(v),
    camera = -0.17 + 0.035 * Math.sin(t * 0.32);
  const s = gpu ? 1.13 : 1.19;
  const point = (x, y, z = 0) => [
    S / 2 + s * (x * Math.cos(camera) - y * Math.sin(camera)),
    S * 0.57 + s * ((x * Math.sin(camera) + y * Math.cos(camera)) * 0.58 - z * 0.93)
  ];
  const quad = (pts, color, edge, w = 1) =>
    polygon(
      c,
      pts.map((a) => point(...a)),
      color,
      edge,
      w
    );
  function component(x, y, w, d, z, h, tint, edge = '#242838') {
    const a = [x, y, z + h],
      b = [x + w, y, z + h],
      cc = [x + w, y + d, z + h],
      dd = [x, y + d, z + h];
    quad([b, [x + w, y, z], [x + w, y + d, z], cc], gainColor(tint, 0.44), edge);
    quad([dd, cc, [x + w, y + d, z], [x, y + d, z]], gainColor(tint, 0.62), edge);
    quad([a, b, cc, dd], tint, edge);
    path(c, [point(...a), point(...b), point(...cc)], gainColor(tint, 1.25), 0.9);
  }
  function traceLine(list, color, width = 1) {
    path(
      c,
      list.map((q) => point(...q)),
      color,
      width
    );
  }
  function pulseOn(a, b, u, color) {
    const s = point(...a),
      e = point(...b),
      x = mix(s[0], e[0], u),
      y = mix(s[1], e[1], u);
    drawPulse(c, x, y, color, 1, 1.4);
  }
  function fan(x, y, z, r) {
    const ring = (radius, fill) =>
      quad(
        Array.from({ length: 48 }, (_, i) => [
          x + radius * Math.cos((TAU * i) / 48),
          y + radius * Math.sin((TAU * i) / 48),
          z
        ]),
        fill
      );
    ring(r + 5, '#9e7152');
    ring(r + 3, '#262735');
    ring(r, '#131c28');
    for (let i = 0; i < 10; i++) {
      const a = t * (scene.presentation?.motionRate ?? 1) * 2.2 + (i * TAU) / 10;
      const polar = (r, b) => [x + r * Math.cos(b), y + r * Math.sin(b), z + 1];
      quad(
        [
          polar(r * 0.18, a),
          polar(r * 0.76, a + 0.06),
          polar(r * 0.97, a + 0.26),
          polar(r * 0.85, a + 0.48),
          polar(r * 0.4, a + 0.48)
        ],
        i % 2 ? '#73808a' : '#65717b',
        '#283440'
      );
      traceLine(
        [polar(r * 0.42, a + 0.46), polar(r * 0.85, a + 0.45), polar(r * 0.97, a + 0.25)],
        '#b4b9af',
        1
      );
    }
    ring(r * 0.24, '#b98052');
    ring(r * 0.16, '#805940');
  }
  const w = physical ? (gpu ? 414 : 262) : 397,
    d = physical ? (gpu ? 170 : 226) : 205,
    x = -w / 2,
    y = -d / 2;
  component(x, y, w, d, -15, 14, physical ? '#547a65' : '#3b4e61', '#1e2b2e');
  for (let i = 0; i < 42; i++) {
    const dx = x + 9 + ((i * 61) % (w - 21)),
      dy = y + 6 + ((i * 29) % (d - 19));
    traceLine(
      [
        [dx, dy, 1],
        [dx + 8, dy, 1],
        [dx + 16, dy + 8, 1],
        [dx + 24, dy + 8, 1]
      ],
      i % 4 ? '#638677' : '#b38a59',
      1.3
    );
    const j = point(dx, dy, 1);
    c.fillStyle = '#aa9670';
    c.fillRect(j[0], j[1], 2, 2);
  }
  if (physical) {
    for (let i = 0; i < (gpu ? 29 : 20); i++)
      component(x + 17 + i * (gpu ? 8 : 10), y + d - 1, 5, 9, -5, 4, '#d3a354');
    for (const dx of [-1, 1])
      for (let j = 0; j < 3; j++)
        component(dx * (gpu ? 84 : 66) - 12, -57 + j * 41, 24, 23, 1, 7, '#424652');
    component(-45, -45, 90, 90, 1, 3, '#bc9363');
    component(-36, -36, 72, 72, 4, 4, '#647f8d');
    for (let k = 0; k < 36; k++) {
      const xx = -32 + (k % 6) * 11,
        yy = -32 + Math.floor(k / 6) * 11;
      component(xx, yy, 9.5, 9, 8, 1, ['#ae988a', '#768ca2', '#7d8f85', '#b38166'][k % 4]);
    }
    const lift = v === 'package' ? 0 : 23 + 70 * smooth(p);
    if (gpu) {
      component(-170, -70, 340, 140, 13 + lift * 0.48, 18, '#565b69');
      for (let f = 0; f < 54; f++)
        component(-168 + f * 6.2, -67, 2, 134, 31 + lift * 0.49, 12, '#9d9996');
      for (const j of [-1, 1])
        traceLine(
          [
            [-156, j * 53, 35 + lift * 0.52],
            [-134, j * 66, 35 + lift * 0.52],
            [126, j * 66, 35 + lift * 0.52],
            [150, j * 44, 35 + lift * 0.52]
          ],
          '#cb8451',
          5
        );
      component(-187, -78, 374, 156, 44 + lift, 12, '#806c60');
      for (const xx of [-114, 0, 114]) fan(xx, 0, 58 + lift, 50);
      for (const xx of [-178, 176])
        for (const yy of [-69, 69]) {
          const q = point(xx, yy, 57 + lift);
          c.fillStyle = '#e4b47d';
          c.fillRect(q[0] - 1.5, q[1] - 1.5, 3, 3);
        }
    } else {
      component(-96, -85, 192, 170, 11 + lift, 12, '#a4a5a1');
      component(-84, -72, 168, 144, 23 + lift, 2, '#bab5a6');
      for (let n = 0; n < 8; n++)
        traceLine(
          [
            [-66, -51 + n * 3, 26 + lift],
            [-22, -51 + n * 3, 26 + lift]
          ],
          '#989b9a',
          1
        );
      const q = point(-11, 10, 26 + lift);
      label(c, 'CPU', q[0] - 21, q[1] - 8, '#b9d1ce');
    }
  } else if (gpu) {
    const palette = ['#efa653', '#82c894', '#81b4dc', '#c798cd'];
    for (let i = 0; i < 4; i++) {
      const yy = -75 + i * 46,
        u = (t * 0.47 + i * 0.08) % 1;
      traceLine(
        [
          [-180, yy, 5],
          [176, yy, 5]
        ],
        '#ab895b',
        5
      );
      for (const [j, xx] of [-129, -34, 69, 139].entries()) {
        component(xx - 16, yy - 15, 32, 30, 3, j === 3 ? 10 : 16, j === 3 ? palette[i] : '#81796a');
        for (let q = 0; q < 4; q++)
          traceLine(
            [
              [xx - 10, yy - 8 + q * 5, 20],
              [xx + 10, yy - 8 + q * 5, 20]
            ],
            '#c39e6d',
            1
          );
      }
      pulseOn([-175, yy, 14], [170, yy, 14], u, i < 2 ? colors.teal : colors.hot);
      const q = point(145, yy, 20);
      if (v === 'outputs' || v === 'payoff') label(c, String(i * 2 + 3), q[0], q[1] - 14, palette[i]);
    }
  } else {
    const nodes = [
      [-142, -29, 'CACHE'],
      [-57, -33, 'DECODE'],
      [40, 24, 'R1 / R2'],
      [131, -9, 'ALU']
    ];
    nodes.forEach(([xx, yy, name], i) => {
      component(xx - 30, yy - 30, 60, 60, 1, 15, '#666e78');
      component(xx - 24, yy - 24, 48, 48, 15, 4, i === 3 ? '#af805c' : '#6d8a8b');
      for (let m = 0; m < 6; m++)
        traceLine(
          [
            [xx - 16, yy - 14 + m * 5, 20],
            [xx + 17, yy - 14 + m * 5, 20]
          ],
          '#c7ac81',
          1
        );
      const q = point(xx - 21, yy + 11, 22);
      label(c, name, q[0], q[1], i === 3 ? colors.hot : colors.teal);
      if (i < nodes.length - 1) {
        const [nx, ny] = nodes[i + 1];
        traceLine(
          [
            [xx + 27, yy, 6],
            [nx - 27, ny, 6]
          ],
          '#b28e5a',
          3
        );
        pulseOn([xx + 27, yy, 8], [nx - 27, ny, 8], (t * 0.51 + i * 0.2) % 1, colors.teal);
      }
    });
    if (v === 'alu' || v === 'writeback' || v === 'payoff') {
      const a = point(120, 65, 2);
      label(c, '2 + 3 → 5', a[0] - 64, a[1], colors.hot);
    }
  }
}
function edgeTexture(image) {
  const m = surface(224, 224),
    c = m.ctx;
  c.drawImage(image, 0, 0, 224, 224);
  const data = c.getImageData(0, 0, 224, 224),
    src = data.data,
    out = c.createImageData(224, 224),
    a = out.data;
  for (let y = 1; y < 223; y++)
    for (let x = 1; x < 223; x++) {
      const i = (y * 224 + x) * 4,
        j = i - 224 * 4 - 4;
      const light = 0.25 * src[i] + 0.57 * src[i + 1] + 0.18 * src[i + 2];
      const diff = light - (0.25 * src[j] + 0.57 * src[j + 1] + 0.18 * src[j + 2]);
      if (diff < 21 || light < 58) continue;
      a[i] = 255;
      a[i + 1] = 205;
      a[i + 2] = 140;
      a[i + 3] = clamp((diff - 17) * 1.7, 0, 150);
    }
  c.putImageData(out, 0, 0);
  return m.canvas;
}
function sheen(c, asset, sweep, t) {
  if (!asset.edges) asset.edges = edgeTexture(asset.image);
  const q = sweep.ctx;
  q.clearRect(0, 0, 224, 224);
  q.drawImage(asset.edges, 0, 0, 224, 224);
  const x = ((t * 0.13) % 1) * 345 - 65,
    g = q.createLinearGradient(x - 35, 0, x + 35, 20);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.5, 'rgba(0,0,0,.72)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  q.globalCompositeOperation = 'destination-in';
  q.fillStyle = g;
  q.fillRect(0, 0, 224, 224);
  q.globalCompositeOperation = 'source-over';
  c.save();
  c.globalCompositeOperation = 'screen';
  c.drawImage(sweep.canvas, 0, 0, S, S);
  c.restore();
}
function animateImage(c, asset, scene, p, time, plan, sweep) {
  c.clearRect(0, 0, S, S);
  if (asset.layers) {
    const g = c.createLinearGradient(0, 0, S, S);
    g.addColorStop(0, '#342536');
    g.addColorStop(0.62, '#191b2c');
    g.addColorStop(1, '#382f3a');
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);
  } else {
    // The far side drifts less than the near side. Leave the last two edges beyond the crop.
    const motion = Math.sin(time * 0.52) * 2.6;
    for (let y = 0; y < S; y += 14) {
      const h = Math.min(S - y, 15),
        d = motion * (y / S - 0.45);
      c.drawImage(
        asset.image,
        0,
        (y / S) * asset.image.height,
        asset.image.width,
        (h / S) * asset.image.height,
        -3 + d,
        y,
        S + 6,
        h
      );
    }
  }
  knownMotion(c, asset, scene, p, time, plan.diagram);
  if (!asset.layers) sheen(c, asset, sweep, time);
  // Feather only the top and bottom of our illustration into its original surrounding light.
  const edge = c.createLinearGradient(0, 0, 0, S);
  edge.addColorStop(0, 'transparent');
  edge.addColorStop(0.12, '#000');
  edge.addColorStop(0.89, '#000');
  edge.addColorStop(1, 'transparent');
  c.globalCompositeOperation = 'destination-in';
  c.fillStyle = edge;
  c.fillRect(0, 0, S, S);
  c.globalCompositeOperation = 'source-over';
}
export function createCutawayStage(plan, art, drawPlate) {
  const plates = sheetSurface(art),
    fallback = makeBackdrop(null),
    frame = surface(W, H),
    artCell = surface(),
    sweep = surface(224, 224);
  const chip = ['cpu-instruction', 'gpu-parallel-lanes'].includes(plan.diagram);
  return (output, scene, index, p, local, time, titleEdit) => {
    const c = frame.ctx,
      role = sceneRole(scene, index, plan.scenes.length),
      asset = plates.get(role) || plates.get('mechanism') || plates.values().next().value;
    const effective = clamp(
      (scene.presentation?.progressStart ?? 0) +
        ((scene.presentation?.progressEnd ?? 1) - (scene.presentation?.progressStart ?? 0)) * p
    );
    c.save();
    c.clearRect(0, 0, W, H);
    stageBackdrop(c, asset?.backdrop || fallback, time);
    const camera = referenceCamera(scene, role, p, time),
      overlay = scene.presentation?.overlay;
    if (asset?.anchors.focus) {
      camera.fx = mix(camera.fx, clamp(asset.anchors.focus.x, 0.22, 0.78), 0.2);
      camera.fy = mix(camera.fy, clamp(asset.anchors.focus.y, 0.25, 0.75), 0.2);
    }
    const center = overlay === 'bottom' ? 622 : 690;
    if (asset || chip) {
      if (asset) animateImage(artCell.ctx, asset, scene, effective, time, plan, sweep);
      else {
        artCell.ctx.clearRect(0, 0, S, S);
        glowing(artCell.ctx, S * 0.48, S * 0.6, S * 0.48, '#374151', 0.7);
        proceduralChip(artCell.ctx, plan, scene, effective, time);
      }
      const sx = W * 0.5 - camera.fx * camera.size + camera.dx,
        sy = center - camera.fy * camera.size + camera.dy;
      c.imageSmoothingEnabled = true;
      c.drawImage(artCell.canvas, sx, sy, camera.size, camera.size);
    } else if (drawPlate) {
      // User-authored or unsupported technical subjects keep their own moving geometry.
      const width = scene.presentation?.framing === 'wide' ? W * 0.94 : W * 1.04;
      const fy = center - (width * 148) / 160 / 2;
      drawPlate(c, scene, index, p, local, time, {
        width,
        x: (W - width) / 2,
        y: fy,
        zoom: 1.02,
        focusX: 0.5,
        focusY: 0.5
      });
    }
    hud(c, scene, p, index, plan.scenes.length);
    sceneCaption(c, scene, p, index === 0 ? titleEdit : undefined);
    c.restore();
    output.drawImage(frame.canvas, 0, 0);
  };
}
