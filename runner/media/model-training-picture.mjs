import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { trainingTimeline, trainingShotAt } from './model-training-timeline.mjs';

GlobalFonts.registerFromPath(fileURLToPath(new URL('./fonts/Bevan-Regular.ttf', import.meta.url)), 'Bevan');
GlobalFonts.registerFromPath(
  fileURLToPath(new URL('./fonts/Barlow-SemiBold.ttf', import.meta.url)),
  'Barlow'
);
const W = 360,
  H = 640,
  TAU = Math.PI * 2,
  ink = '#101426',
  cream = '#ffebbb',
  amber = '#ffc759',
  mint = '#81e6d2';
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const mix = (a, b, v) => a + (b - a) * v;
const ease = (v) => {
  v = clamp(v);
  return v * v * (3 - 2 * v);
};
const snap = Math.round;
function rect(c, x, y, w, h, fill) {
  c.fillStyle = fill;
  c.fillRect(snap(x), snap(y), Math.max(1, snap(w)), Math.max(1, snap(h)));
}
function chain(c, points, closed = false) {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(snap(x), snap(y)) : c.moveTo(snap(x), snap(y))));
  if (closed) c.closePath();
}
function poly(c, points, fill, stroke = undefined, lw = 1) {
  chain(c, points, true);
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = lw;
    c.stroke();
  }
}
function line(c, pts, color, lw = 1) {
  chain(c, pts);
  c.strokeStyle = color;
  c.lineWidth = lw;
  c.stroke();
}
function ellipse(c, x, y, rx, ry, color, stroke, sw = 1) {
  c.beginPath();
  c.ellipse(snap(x), snap(y), rx, ry, 0, 0, TAU);
  if (color) {
    c.fillStyle = color;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = sw;
    c.stroke();
  }
}
function box(x, y, w, h, r = 4) {
  return [
    [x + r, y],
    [x + w - r, y],
    [x + w, y + r],
    [x + w, y + h - r],
    [x + w - r, y + h],
    [x + r, y + h],
    [x, y + h - r],
    [x, y + r]
  ];
}
function shade(c, x1, y1, x2, y2, stops) {
  const g = c.createLinearGradient(x1, y1, x2, y2);
  for (const [at, col] of stops) g.addColorStop(at, col);
  return g;
}
function word(c, s, x, y, size, fill, align = 'left', face = 'Barlow') {
  c.fillStyle = fill;
  c.font = (face === 'Bevan' ? '' : 'bold ') + size + 'px ' + face + ', sans-serif';
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillText(String(s), x, y);
}
function bolt(c, x, y, r = 2.7) {
  ellipse(c, x, y, r, r, '#a8a29a', ink, 1);
  line(
    c,
    [
      [x - r * 0.6, y + r * 0.35],
      [x + r * 0.5, y - r * 0.45]
    ],
    '#424657',
    1
  );
}
function sheen(c, x, y, r, color) {
  poly(
    c,
    [
      [x, y - r],
      [x + 1.2, y - 1.2],
      [x + r, y],
      [x + 1.2, y + 1.2],
      [x, y + r],
      [x - 1.3, y + 1.2],
      [x - r, y],
      [x - 1.3, y - 1.2]
    ],
    color
  );
}
function printGround(c) {
  const sky = shade(c, 0, 95, 0, 440, [
    [0, '#111729'],
    [0.53, '#192c41'],
    [1, '#41515d']
  ]);
  rect(c, -360, -180, 1080, 800, sky);
  // A painted arcade cabinet, behind a continuous ruled landing rail. The rail and
  // cabinet stay fixed so the distance between the prediction and landing is visible.
  for (let n = -1; n < 4; n++) {
    const x = n * 170 - 45;
    poly(
      c,
      [
        [x, 150],
        [x + 10, 140],
        [x + 153, 140],
        [x + 161, 150],
        [x + 161, 376],
        [x, 376]
      ],
      '#26364b',
      '#172337',
      1.6
    );
    poly(
      c,
      [
        [x + 5, 155],
        [x + 16, 147],
        [x + 145, 147],
        [x + 154, 154],
        [x + 154, 366],
        [x + 5, 366]
      ],
      '#1a2b41',
      '#41515c',
      1
    );
    for (let j = 0; j < 24; j++) {
      const px = x + 11 + ((j * 71) % 136),
        py = 168 + ((j * 59) % 172);
      if (j % 3 === 0) {
        rect(c, px - 1, py, 3, 1, '#536578');
        rect(c, px, py - 1, 1, 3, '#536578');
      } else rect(c, px, py, 1, 1, '#44576a');
    }
    // Art-deco mountain silhouettes and copper skyline are screened onto the backglass.
    const horizon = 320;
    poly(
      c,
      [
        [x + 6, 331],
        [x + 21, horizon],
        [x + 35, 325],
        [x + 49, 309],
        [x + 65, 321],
        [x + 98, 291],
        [x + 130, 321],
        [x + 154, 306],
        [x + 154, 368],
        [x + 6, 368]
      ],
      '#304356'
    );
    poly(
      c,
      [
        [x + 32, 350],
        [x + 61, 331],
        [x + 83, 337],
        [x + 121, 315],
        [x + 152, 327],
        [x + 154, 368],
        [x + 32, 368]
      ],
      '#3c4e5a'
    );
    for (let i = 0; i < 9; i++) {
      const bx = x + 8 + i * 16,
        h = 8 + ((i * 17) % 34);
      rect(c, bx, 367 - h, 10, h, '#26374c');
      if (i % 3 === 0) rect(c, bx + 3, 365 - h, 2, 3, '#7b7c77');
    }
    line(
      c,
      [
        [x + 7, 362],
        [x + 150, 362]
      ],
      '#5e6162',
      1
    );
  }
  rect(c, -380, 371, 1120, 80, '#383748');
  rect(c, -380, 371, 1120, 3, '#9e8c79');
  poly(
    c,
    [
      [-350, 375],
      [720, 375],
      [760, 406],
      [-370, 406]
    ],
    '#655558'
  );
  for (let k = -19; k < 31; k++) {
    const x = k * 23;
    line(
      c,
      [
        [x, 375],
        [x + 10, 405]
      ],
      '#4a424e',
      1
    );
  }
  for (const y of [380, 386, 396])
    line(
      c,
      [
        [-370, y],
        [720, y]
      ],
      y === 386 ? '#84706a' : '#514554',
      1
    );
  rect(c, -370, 404, 1120, 8, '#1f2839');
  rect(c, -370, 406, 1120, 4, '#c1ab83');
  rect(c, -370, 412, 1120, 12, '#3e4a55');
  rect(c, -370, 415, 1120, 2, '#72808a');
  for (let i = -22; i < 38; i++) {
    const x = i * 18;
    rect(c, x, 404, 2, i % 5 ? 4 : 6, '#5d4c45');
    if (i % 3 === 0) bolt(c, x, 418, 1.5);
  }
  rect(c, -370, 424, 1120, 148, '#28283b');
  rect(c, -370, 425, 1120, 3, '#655062');
  for (let i = -3; i < 6; i++) {
    const x = i * 102;
    poly(c, box(x + 3, 435, 95, 66, 6), '#363348', '#514458');
    poly(c, box(x + 7, 439, 87, 58, 4), '#292b40', '#1b2335');
    for (let j = 0; j < 6; j++) {
      const xx = x + 18 + j * 10;
      line(
        c,
        [
          [xx, 471],
          [xx + 8, 455]
        ],
        '#161e30',
        3
      );
      line(
        c,
        [
          [xx + 1, 471],
          [xx + 9, 455]
        ],
        '#555260',
        1
      );
    }
    bolt(c, x + 12, 445, 1.7);
    bolt(c, x + 88, 489, 1.7);
  }
  rect(
    c,
    -370,
    508,
    1120,
    300,
    shade(c, 0, 505, 0, 610, [
      [0, '#222236'],
      [1, '#11192b']
    ])
  );
}
function painterBackdrop() {
  const im = createCanvas(900, 810),
    c = im.getContext('2d');
  c.translate(249, 87);
  printGround(c);
  return im;
}
function goldStar(c, x, y, size, time = 0, caught = false) {
  c.save();
  c.translate(snap(x), snap(y));
  c.rotate((caught ? 0.04 : Math.sin(time * 5) * 0.11) - 0.065);
  const p = Array.from({ length: 10 }, (_, j) => {
    const a = -Math.PI / 2 + (j * Math.PI) / 5,
      r = (j % 2 ? 0.46 : 1) * size;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  poly(
    c,
    p.map(([X, Y]) => [X + 1.8, Y + 3]),
    '#883e32',
    ink,
    1.5
  );
  poly(c, p, '#f8af38', '#713f2e', 1);
  for (let j = 0; j < 10; j++)
    poly(
      c,
      [[0, 1], p[j], p[(j + 1) % 10]],
      [
        '#fff3ac',
        '#fbd16a',
        '#f9ba40',
        '#dfa039',
        '#fbd16a',
        '#b97534',
        '#f3bc45',
        '#ffdf76',
        '#e9a03a',
        '#fff0a2'
      ][j]
    );
  line(c, [p[9], p[0], p[1]], '#fff5c6', 1.5);
  c.restore();
}
function fallbackRover(c, w, h) {
  const x = -w / 2,
    y = -h;
  const v = (a, b) => [x + a * w, y + b * h];
  for (const xx of [0.18, 0.74]) {
    const [cx, cy] = v(xx, 0.84);
    ellipse(c, cx, cy, w * 0.115, h * 0.16, '#202837', '#92958b', 2);
    ellipse(c, cx, cy, w * 0.055, h * 0.07, '#d8b56b');
  }
  poly(
    c,
    [
      [0.04, 0.67],
      [0.15, 0.56],
      [0.75, 0.57],
      [0.96, 0.69],
      [0.9, 0.8],
      [0.12, 0.82]
    ].map(([a, b]) => v(a, b)),
    '#bc8b3d',
    ink,
    2
  );
  poly(
    c,
    [
      [0.14, 0.48],
      [0.1, 0.2],
      [0.17, 0.15],
      [0.31, 0.43],
      [0.7, 0.43],
      [0.85, 0.12],
      [0.92, 0.16],
      [0.88, 0.52],
      [0.7, 0.63],
      [0.31, 0.6]
    ].map(([a, b]) => v(a, b)),
    '#c0baa4',
    '#151c2e',
    2
  );
  poly(
    c,
    [
      [0.14, 0.2],
      [0.2, 0.19],
      [0.33, 0.42],
      [0.7, 0.42],
      [0.85, 0.17],
      [0.87, 0.2],
      [0.74, 0.49],
      [0.31, 0.5]
    ].map(([a, b]) => v(a, b)),
    '#fde2a1'
  );
}
function fallbackLauncher(c, w, h) {
  const x = -w / 2,
    y = -h;
  poly(c, box(x + 6, y + h * 0.58, w - 10, h * 0.38, 5), '#d7a558', ink, 2);
  rect(c, x + 4, -7, w - 3, 6, '#373849');
  c.save();
  c.translate(x + w * 0.49, y + h * 0.61);
  c.rotate(-0.7);
  poly(c, box(-w * 0.3, -h * 0.12, w * 0.65, h * 0.24, 2), '#b5b5b1', ink, 2);
  for (let k = 0; k < 6; k++)
    line(
      c,
      [
        [-w * 0.2 + k * 4, -h * 0.13],
        [-w * 0.24 + k * 4, h * 0.13]
      ],
      '#776a6a',
      2.2
    );
  rect(c, w * 0.21, -h * 0.17, w * 0.15, h * 0.34, '#edb95b');
  c.restore();
}
function drawImageOr(c, img, x, bottom, width, aspect, fallback) {
  const height = img ? (width * img.height) / img.width : width * aspect;
  c.save();
  c.translate(snap(x), snap(bottom));
  if (img) c.drawImage(img, -width / 2, -height, width, height);
  else fallback(c, width, height);
  c.restore();
  return { x: x - width / 2, y: bottom - height, width, height };
}
function shadow(c, x, y, w) {
  ellipse(c, x, y, w * 0.44, w * 0.055, '#17212dbc');
  ellipse(c, x, y, w * 0.32, w * 0.026, '#121726');
}
const floor = 405;
function launcher(c, art, compression = 0) {
  const w = 105,
    base = 404;
  shadow(c, 29, 404, w);
  c.save();
  c.translate(0, base);
  c.scale(1, 1 - 0.06 * compression);
  c.translate(0, -base);
  const place = drawImageOr(c, art.launcher, 29, base, w, 1.13, fallbackLauncher);
  c.restore();
  return { mouth: [place.x + place.width * 0.89, place.y + place.height * 0.13], place };
}
function rover(c, art, x, bounce = 0, drive = 0) {
  const w = roverWidth,
    base = floor - 2 - bounce;
  shadow(c, x, floor - 0.3, w);
  const image = drawImageOr(c, art.rover, x - w * 0.054, base, w, 0.82, fallbackRover);
  if (Math.abs(drive) > 1) {
    for (let i = 0; i < 3; i++) {
      const left = drive > 0;
      const xx = x + (left ? -1 : 1) * (w * 0.42 + i * 4.5);
      line(
        c,
        [
          [xx, base - 7 - i * 4],
          [xx + (left ? -7 : 7), base - 7 - i * 4]
        ],
        '#a3aaa0',
        1.3
      );
    }
  }
  return [x, image.y + image.height * 0.24];
}
function camera(c, cx, cy, zoom) {
  c.translate(W / 2, H * 0.53);
  c.scale(zoom, zoom);
  c.translate(-cx, -cy);
}
function pin(c, s, x, y, color) {
  c.font = 'bold 11px Barlow, sans-serif';
  const w = c.measureText(s).width + 12;
  poly(c, box(x - w / 2, y - 9, w, 18, 2), '#182537', color, 1);
  word(c, s, x, y, 11, cream, 'center');
}
function arrow(c, x1, y, x2, col) {
  line(
    c,
    [
      [x1, y],
      [x2, y]
    ],
    ink,
    4
  );
  line(
    c,
    [
      [x1, y],
      [x2, y]
    ],
    col,
    2
  );
  for (const [x, dir] of [
    [x1, 1],
    [x2, -1]
  ])
    poly(
      c,
      [
        [x, y],
        [x + 5 * dir, y - 3],
        [x + 5 * dir, y + 3]
      ],
      col
    );
}
function backdropStage(c, pan = 0) {
  const g = c.createRadialGradient(168, 318, 21, 181, 315, 375);
  g.addColorStop(0, '#26374b');
  g.addColorStop(0.59, '#182238');
  g.addColorStop(1, '#0e152a');
  rect(c, 0, 0, W, H, g);
  for (let j = 0; j < 3; j++) {
    const x = -110 + j * 230 + pan;
    line(
      c,
      [
        [x, 590],
        [x + 90, 500],
        [x + 90, 398]
      ],
      '#233047',
      3
    );
    for (let k = 0; k < 4; k++) rect(c, x + 92, 435 + k * 7, 11, 2, '#26354a');
  }
}
function bigPlate(c, title, detail) {
  const max = 320;
  const chunks = (str, px) => {
    c.font = px + 'px Bevan, Georgia, serif';
    const out = [];
    let now = '';
    for (const w of str.split(/\s+/)) {
      if (now && c.measureText(now + ' ' + w).width > max) {
        out.push(now);
        now = w;
      } else now = now ? now + ' ' + w : w;
    }
    if (now) out.push(now);
    return out;
  };
  const words = String(title || '')
    .trim()
    .toUpperCase();
  let px = 22,
    parts = chunks(words, px);
  while (px > 10 && (parts.length > 2 || parts.some((v) => c.measureText(v).width > max)))
    parts = chunks(words, --px);
  const w = Math.min(339, Math.max(...parts.map((v) => c.measureText(v).width)) + 22),
    h = parts.length * px * 1.16 + 12,
    x = (W - w) / 2,
    y = 62;
  poly(c, box(x + 2, y + 4, w, h, 3), '#201725');
  poly(
    c,
    box(x, y, w, h, 3),
    shade(c, 0, y, 0, y + h, [
      [0, '#fff5cf'],
      [0.56, '#f7e4b3'],
      [1, '#dfbd8d']
    ]),
    '#826047',
    1.5
  );
  line(
    c,
    [
      [x + 4, y + 2],
      [x + w - 4, y + 2]
    ],
    '#fffbe4',
    1
  );
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = px + 'px Bevan, Georgia, serif';
  c.fillStyle = '#292339';
  parts.forEach((s, i) => c.fillText(s, W / 2, y + 6 + (i + 0.5) * px * 1.16, max));
  c.font = 'bold 12px Barlow, sans-serif';
  const caption = String(detail || '').toUpperCase(),
    sw = Math.min(324, c.measureText(caption).width + 16),
    sy = y + h + 4;
  poly(
    c,
    [
      [180 - sw / 2, sy],
      [180 + sw / 2, sy],
      [180 + sw / 2 - 3, sy + 16],
      [180 - sw / 2 + 3, sy + 16]
    ],
    '#a95634',
    '#3b2632',
    1
  );
  line(
    c,
    [
      [182 - sw / 2, sy + 1],
      [178 + sw / 2, sy + 1]
    ],
    '#ffb871',
    0.8
  );
  c.fillStyle = cream;
  c.fillText(caption, 180, sy + 8, sw - 10);
}
const playX = (s) => 49 + clamp(s) * 303;
function needle(c, x, y, r, angle, tint) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  poly(
    c,
    [
      [-2, 4],
      [-1, -r * 0.76],
      [0, -r * 0.9],
      [2, -r * 0.76],
      [2, 4]
    ],
    '#342c39',
    ink,
    1
  );
  line(
    c,
    [
      [0.5, -r * 0.18],
      [0.5, -r * 0.74]
    ],
    tint,
    2.2
  );
  ellipse(c, 0, 0, r * 0.16, r * 0.16, '#8c662f', cream, 1);
  c.restore();
}
function dial(c, x, y, r, val, tint, background = true) {
  if (background) {
    ellipse(c, x + 2, y + 4, r + 3, r + 3, '#101b30');
    ellipse(c, x, y, r + 2, r + 2, '#765742', '#161e30', 2);
    const gold = shade(c, x - r * 0.7, y - r, x + r * 0.5, y + r, [
      [0, '#fff0b2'],
      [0.16, '#ddaf64'],
      [0.43, '#9c6639'],
      [0.58, '#c89249'],
      [0.81, '#e0b66b'],
      [1, '#725138']
    ]);
    ellipse(c, x, y, r, r, gold, '#f8d289', 1);
    ellipse(c, x, y, r * 0.85, r * 0.85, null, '#685036', 1.3);
    for (let i = 0; i < 19; i++) {
      const a = -Math.PI * 1.26 + (i * TAU * 0.76) / 18;
      line(
        c,
        [
          [x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8],
          [x + Math.cos(a) * r * 0.94, y + Math.sin(a) * r * 0.94]
        ],
        i % 3 ? '#7e5835' : '#fff0ba',
        i % 3 ? 1 : 1.5
      );
    }
  }
  needle(c, x, y, r, (-0.69 + 1.39 * clamp(val)) * Math.PI, tint);
}
function consoleBase(c) {
  const plate = shade(c, 0, 194, 0, 445, [
    [0, '#628482'],
    [0.14, '#3f7774'],
    [0.62, '#31525e'],
    [1, '#293a4b']
  ]);
  poly(c, box(8, 218, 344, 211, 18), '#111d31', '#0d1524', 3);
  poly(c, box(7, 205, 344, 211, 15), plate, '#a5ae8c', 2);
  poly(c, box(19, 220, 320, 180, 9), '#2b4450', '#223044', 2);
  for (let j = 0; j < 6; j++) {
    const x = 33 + j * 53;
    line(
      c,
      [
        [x, 229],
        [x + 10, 239],
        [x + 10, 255]
      ],
      '#64877a',
      2
    );
    for (let k = 0; k < 5; k++) rect(c, x + k * 3, 383, 2, 5, '#b49b61');
  }
  for (const [x, y] of [
    [22, 219],
    [335, 219],
    [22, 398],
    [335, 398]
  ])
    bolt(c, x, y, 4);
}
function consoleReadout(c, text, x, y, width, tint = cream) {
  poly(c, box(x - width / 2, y - 12, width, 24, 3), '#1c2938', '#8e8780', 1);
  word(c, text, x, y, 13, tint, 'center');
}
function titleHud(c, state, timeline) {
  const { shot, iteration } = state,
    held = ['test', 'catch', 'loop'].includes(shot.id);
  const left = held ? 'HELD-OUT LAUNCH' : shot.id === 'hook' ? 'FIRST LAUNCH' : 'TRAINING DATA';
  c.font = 'bold 10px Barlow, sans-serif';
  const tw = c.measureText(left).width + 18;
  poly(c, box(23, 31, tw, 17, 2), '#d2ab71', '#8d704f', 1);
  word(c, left, 23 + tw / 2, 39, 10, ink, 'center');
  const label = held
    ? 'WEIGHTS LOCKED'
    : shot.id === 'train'
      ? 'STEP ' + iteration + ' / ' + timeline.examples.length
      : 'MODEL TRAINING';
  c.font = 'bold 10px Barlow, sans-serif';
  const rw = c.measureText(label).width + 25,
    x = 337 - rw;
  poly(c, box(x, 31, rw, 17, 2), '#253044', '#ada285', 1);
  ellipse(c, x + 8, 39, 2.15, 2.15, held ? mint : amber);
  word(c, label, x + 15, 39, 10, cream);
}
function contactBurst(c, x, y, r, p, color = amber) {
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8 + 0.25,
      d = r * (0.6 + p * 1.1);
    const q = [x + Math.cos(a) * d, y + Math.sin(a) * d];
    const end = [
      x + Math.cos(a) * (d + Math.max(1, 6 * (1 - p))),
      y + Math.sin(a) * (d + Math.max(1, 6 * (1 - p)))
    ];
    line(c, [q, end], i % 2 ? color : cream, i % 3 ? 1.5 : 2.2);
  }
}
function flyPoint(start, end, yEnd, p) {
  return [mix(start[0], end, p), mix(start[1], yEnd, p) - 4 * 90 * p * (1 - p)];
}
function throwStar(c, from, end, yEnd, frac, time, phase = 'fly') {
  const progress = clamp(frac);
  const pt = flyPoint(from, end, yEnd, progress);
  if (progress > 0.005 && progress < 0.999) {
    const tail = [];
    for (let i = 0; i < 8; i++) tail.push(flyPoint(from, end, yEnd, clamp(progress - 0.14 + i * 0.018)));
    line(c, tail, '#966746', 3.3);
    line(c, tail.slice(3), '#ffcf76', 1.5);
    for (let j = 0; j < 3; j++) {
      const q = tail[j * 2];
      sheen(c, q[0] + 2 * j - 5, q[1] - 4, 2.3 - j * 0.3, '#ffe5a1');
    }
  }
  goldStar(c, pt[0], pt[1], 13.7, time, phase === 'caught');
  return pt;
}
function readNumber(n) {
  return Number(n).toFixed(2);
}
function stripCard(c, segments, y = 484) {
  c.font = 'bold 12px Barlow, sans-serif';
  const widths = segments.map((s) =>
      Math.max(s.minWidth ?? 58, c.measureText(s.label).width + 12, c.measureText(s.value).width + 28)
    ),
    w = widths.reduce((a, b) => a + b, 0),
    left = (W - w) / 2;
  poly(c, box(left + 2, y + 3, w, 47, 4), '#101322');
  poly(c, box(left, y, w, 47, 4), '#212e3d', '#b5a27e', 1.1);
  let x = left;
  for (const [i, s] of segments.entries()) {
    if (i)
      line(
        c,
        [
          [x, y + 5],
          [x, y + 40]
        ],
        '#59676c',
        1
      );
    word(c, s.label, x + widths[i] / 2, y + 11, 10, '#d4bd91', 'center');
    word(c, s.value, x + widths[i] / 2, y + 30, 16, s.color || cream, 'center', 'Bevan');
    x += widths[i];
  }
}
const pct = (n) => Math.round(n * 100) + '%';
const roverWidth = 104;
const dockX = 98;
const dockLens = { cx: 45, cy: 338, z: 2.45 };
const planeY = floor - 44;
const closePulse = (time, event, width) => {
  const t = (time - event) / width;
  return t >= 0 && t < 1 ? 1 - t : 0;
};
const between = (t, a, b) => clamp((t - a) / Math.max(0.001, b - a));
function cabinet(c, art, state, time, clock) {
  const { shot, progress: p, example: e } = state;
  const editing = shot.id === 'adjust';
  const bx = mix(
    e.before.bias,
    e.after.bias,
    editing ? ease(between(time, clock('bias'), clock('bias') + 0.52)) : 0
  );
  const gn = mix(
    e.before.gain,
    e.after.gain,
    editing ? ease(between(time, clock('gain'), clock('gain') + 0.52)) : 0
  );
  const second = time >= clock('gain'),
    first = time >= clock('bias');
  let zoom = 1,
    cx = 180,
    cy = 331;
  if (editing) {
    if (p < 0.18) {
      zoom = mix(1.08, 1.2, ease(p / 0.18));
    } else if (!second) {
      zoom = mix(1.38, 1.6, ease((p - 0.18) / 0.35));
      cx = 126;
    } else if (p < 0.88) {
      zoom = 1.62;
      cx = 242;
    } else {
      zoom = mix(1.62, 1.06, ease((p - 0.88) / 0.12));
      cx = mix(242, 180, ease((p - 0.88) / 0.12));
    }
  } else {
    zoom = p < 0.42 ? mix(1.47, 1.15, ease(p / 0.42)) : 1.15;
    cx = mix(126, 180, ease(p / 0.4));
  }
  backdropStage(c);
  c.save();
  camera(c, cx, cy, zoom);
  // The meter pack occupies the rover's chassis. Cutting from the rover to its lifted
  // basket and wheels keeps the interior geographically connected to the game.
  if (art.rover) {
    const w = 487,
      h = (w * art.rover.height) / art.rover.width,
      x = 170 - w / 2,
      yy = 441 - h;
    c.save();
    c.globalAlpha = 0.65;
    c.drawImage(art.rover, x, yy, w, h);
    c.restore();
    poly(c, box(12, 235, 318, 159, 13), '#243a46', '#52605c', 3);
  }
  // Bundled speaker wires, knurled input-couplings, and the meter case connect to the rover.
  for (const side of [-1, 1]) {
    const b = 180 + side * 154,
      h = 304;
    for (let j = 0; j < 3; j++) {
      const w = [
        [b, h + j * 12],
        [b + side * (19 + j * 3), h + j * 12],
        [b + side * (38 + j * 3), h + j * 12 + 24],
        [b + side * 87, h + j * 12 + 24]
      ];
      line(c, w, ink, 7);
      line(c, w, ['#6a6353', '#915939', '#516b72'][j], 4);
      line(
        c,
        w.map(([x, y]) => [x, y - 1]),
        ['#aa9668', '#c38151', '#829795'][j],
        1
      );
    }
  }
  const cw = 312,
    ch = art.console ? (cw * art.console.height) / art.console.width : 185,
    bottom = 408,
    x = 180 - cw / 2,
    y = bottom - ch;
  if (art.console) c.drawImage(art.console, x, y, cw, ch);
  else consoleBase(c);
  const keys = [
    { x: 0.316, v: bx, l: 'START', t: amber, selected: !second },
    { x: 0.684, v: gn, l: 'SPEED WEIGHT', t: mint, selected: second }
  ];
  for (const k of keys) {
    const dx = x + cw * k.x,
      dy = y + ch * 0.515,
      r = cw * 0.12;
    if (!art.console) dial(c, dx, dy, r, k.v, k.t);
    else {
      const a = (-0.68 + 1.36 * clamp(k.v)) * Math.PI;
      needle(c, dx, dy, r * 0.94, a, k.t);
      // The dial shows its actual learned coefficient. The scale is the same for both knobs.
      word(c, readNumber(k.v), dx, dy + r * 0.45, 12, k.t, 'center');
    }
    const lit = editing && k.selected && (k.x > 0.5 ? second : first);
    const ly = dy + r + 18;
    consoleReadout(c, k.l, dx, ly, k.x > 0.5 ? 95 : 62, lit ? k.t : '#d1cfbb');
    if (lit) {
      const lo = (-0.68 + 1.36 * (k.x > 0.5 ? e.before.gain : e.before.bias)) * Math.PI - Math.PI / 2,
        hi = (-0.68 + 1.36 * k.v) * Math.PI - Math.PI / 2;
      c.beginPath();
      c.arc(dx, dy, r * 0.76, lo, Math.max(lo + 0.018, hi));
      c.strokeStyle = k.t;
      c.lineWidth = 2.5;
      c.stroke();
      ellipse(c, dx, dy, r * 1.22, r * 1.15, null, k.t, 1);
      sheen(c, dx + r * 0.89, dy - r * 0.75, 3, '#ffebb2');
    }
  }
  if (!editing) {
    // A light moves through the model before the output appears.
    const f = ease(between(p, 0.12, 0.52));
    line(
      c,
      [
        [72, 420],
        [114, 420],
        [123, 430],
        [224, 430],
        [234, 420],
        [286, 420]
      ],
      '#695b50',
      2
    );
    if (f > 0 && f < 1) {
      const xx = mix(75, 285, f);
      sheen(c, xx, xx > 120 && xx < 226 ? 430 : 420, 5, mint);
    }
  }
  c.restore();
  const active = editing
    ? second
      ? 'result'
      : first
        ? 'add'
        : 'multiply'
    : p < 0.17
      ? 'input'
      : time < clock('predict', 1) - 0.22
        ? 'multiply'
        : time < clock('predict', 1)
          ? 'add'
          : 'result';
  calculation(c, e.speed, bx, gn, active, editing ? e.guess : null);
}
function worldLens(state, time, clock) {
  const { shot, progress: p, example: e } = state,
    g = playX(e.guess),
    a = playX(e.actual);
  switch (shot.id) {
    case 'hook': {
      if (time < clock('launch')) return dockLens;
      if (time < clock('predict')) {
        const f = between(time, clock('launch'), clock('predict'));
        return { cx: mix(58, 125, ease(f)), cy: mix(317, 296, ease(f)), z: mix(2.12, 1.29, ease(f)) };
      }
      if (time < clock('miss')) {
        const f = between(time, clock('predict'), clock('miss'));
        return { cx: mix(147, (g + a) / 2, ease(f)), cy: mix(302, 347, ease(f)), z: mix(1.16, 1.48, f) };
      }
      return { cx: (g + a) / 2, cy: 358, z: mix(1.47, 1.62, p) };
    }
    case 'example': {
      const f = ease(between(time, shot.start + 0.2, clock('label')));
      return { cx: mix(56, a, f), cy: mix(330, 352, f), z: mix(1.85, 1.72, f) };
    }
    case 'compare':
      return { cx: (g + a) / 2, cy: 364, z: mix(1.42, 1.63, ease(p)) };
    case 'retry':
      return { cx: mix((a + g) / 2, a - 23, ease(p * 0.92)), cy: 355, z: mix(1.3, 1.75, ease(p)) };
    case 'train': {
      // Widen as the examples accelerate. The camera follows the mechanism over
      // a continuous rail, letting the star and counter carry the final rhythm.
      if (e.iteration >= 5 && e.iteration <= 8)
        return { cx: mix(166, 178, ease((e.iteration - 5) / 3)), cy: 348, z: 1.4 };
      if (e.iteration >= 9 && e.iteration <= 11) return { cx: 190, cy: 360, z: 1.66 };
      return { cx: mix(142, 163, ease(p)), cy: 335, z: mix(1.16, 1.06, ease(p)) };
    }
    case 'test':
      return { cx: mix(128, playX(e.guess) - 4, ease(p)), cy: mix(327, 344, ease(p)), z: mix(1.19, 1.54, p) };
    case 'catch':
      return { cx: playX(e.guess) + 3, cy: 361, z: mix(2.18, 2.63, ease(p)) };
    case 'loop':
      return {
        cx: mix(playX(e.guess) + 3, dockLens.cx, state.dockProgress),
        cy: mix(361, dockLens.cy, state.dockProgress),
        z: mix(2.63, dockLens.z, state.dockProgress)
      };
    default:
      return { cx: 172, cy: 338, z: 1.1 };
  }
}
function caughtStar(c, art, x, y, time, roverX, bounce = 0) {
  const halo = c.createRadialGradient(x, y, 2, x, y, 23);
  halo.addColorStop(0, '#ffde754a');
  halo.addColorStop(1, '#fed67500');
  ellipse(c, x, y, 23, 23, halo);
  goldStar(c, x, y, 14.7, time, true);
  if (!art.rover) return;
  // The star settles behind the basket's front wire. Use the same sprite region
  // so brass stays foreground while the open air between the wires remains transparent.
  const w = roverWidth,
    h = (w * art.rover.height) / art.rover.width,
    base = floor - 2 + bounce,
    cx = roverX - w * 0.054;
  c.save();
  c.beginPath();
  c.rect(cx + w * 0.2 - w / 2, base - h * 0.735, w * 0.68, h * 0.22);
  c.clip();
  c.drawImage(art.rover, cx - w / 2, base - h, w, h);
  c.restore();
}
function knownStar(c, x, y) {
  const points = Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 ? 5 : 12,
      angle = (i * Math.PI) / 5 - Math.PI / 2;
    return [x + Math.cos(angle) * r, y + Math.sin(angle) * r];
  });
  poly(c, points, '#423b5880', ink, 3);
  poly(c, points, '#fce59c25', '#ffe1a2', 1.3);
  for (let i = -4; i <= 4; i += 4)
    line(
      c,
      [
        [x + i - 1, y + 3],
        [x + i + 2, y - 2]
      ],
      '#e8ca86',
      1
    );
}
function playScene(c, art, scenery, state, time, timeline, clock) {
  const { shot, progress: p, example: e, phase, phaseProgress: f } = state,
    id = shot.id,
    prev = timeline.examples[Math.max(0, e.iteration - 2)];
  const guess = playX(e.guess),
    actual = playX(e.actual),
    next = playX(e.nextGuess);
  let position = guess,
    flight = 1,
    landed = false,
    caught = false,
    impact = 0,
    drive = 0;
  if (id === 'hook') {
    position = mix(dockX, guess, ease(between(time, clock('launch'), clock('predict'))));
    flight = between(time, clock('launch'), clock('miss'));
    landed = time >= clock('miss');
    impact = closePulse(time, clock('miss'), 0.3);
  } else if (id === 'example') {
    flight = between(time, shot.start + 0.24, clock('label'));
    landed = time >= clock('label');
    impact = closePulse(time, clock('label'), 0.3);
  } else if (id === 'compare') landed = true;
  else if (id === 'retry') {
    flight = between(time, shot.start + 0.14, clock('closer'));
    position = mix(guess, next, ease(clamp(p * 2.1)));
    landed = time >= clock('closer');
    impact = closePulse(time, clock('closer'), 0.31);
  } else if (id === 'train') {
    const prevGuess = playX(prev.guess);
    position = phase === 'predict' ? mix(prevGuess, guess, ease(f * 2.7)) : guess;
    flight = phase === 'predict' ? f : 1;
    landed = phase !== 'predict';
    drive = phase === 'predict' ? (guess - prevGuess) * (1 - ease(f * 2.7)) : 0;
    impact = phase === 'compare' ? 1 - f : 0;
  } else if (id === 'test') {
    position = mix(playX(prev.guess), guess, ease(between(time, shot.start, clock('aim'))));
    flight = between(time, clock('aim'), clock('catch'));
  } else if (id === 'catch') {
    position = guess;
    caught = true;
    impact = closePulse(time, clock('catch'), 0.33);
  } else if (id === 'loop') {
    position = mix(guess, dockX, state.dockProgress);
    drive = -17 * Math.sin(Math.PI * state.dockProgress);
    flight = 0;
  }
  const { cx, cy, z } = worldLens(state, time, clock);
  c.save();
  camera(c, cx, cy, z);
  c.drawImage(scenery, -249, -87);
  if (art.range) {
    // The observed rail in the observatory backdrop meets the wheels; its distant
    // mountains move less than the foreground as the camera follows the throw.
    const w = 505,
      h = (w * art.range.height) / art.range.width,
      slide = (cx - 164) * 0.19;
    c.drawImage(art.range, -80 + slide, floor - 0.898 * h, w, h);
  }
  // The release position is fixed; every star traverses the same-height landing plane.
  // The shortened training montage compresses playback of successive complete examples.
  const mouth = launcher(c, art, flight < 0.04 && id !== 'loop' ? Math.sin(clamp(p * 5) * Math.PI) : 0).mouth;
  const dip = caught ? Math.sin(clamp(p * 5.3) * Math.PI) * 5.2 : 0;
  rover(c, art, position, -dip, drive);
  const resting = planeY + 35;
  if (caught) {
    caughtStar(c, art, actual, planeY - 6 + ease(p * 4) * 3 + dip, time, position, dip);
    if (impact > 0) contactBurst(c, actual, planeY, 11, 1 - impact, mint);
    if (p > 0.04 && p < 0.27) {
      for (let i = 0; i < 3; i++) {
        const q = (p - 0.04) * 4;
        sheen(
          c,
          actual + (i - 1) * (25 + q * 8),
          planeY - 20 - 12 * Math.sin(q * 3) + (i % 2) * 4,
          1.7 + Math.sin(q * Math.PI),
          i % 2 ? cream : amber
        );
      }
    }
  } else if (id === 'loop') {
    // Let the caught star descend into the collection bin as the rover drives back.
    // The chassis conceals the star below the front basket wire.
    const stored = ease(between(state.dockProgress, 0.10, 0.72));
    if (stored < 1) {
      c.save();
      c.beginPath();
      c.rect(position - roverWidth / 2, 0, roverWidth, floor - 26);
      c.clip();
      caughtStar(c, art, position + actual - guess, planeY - 3 + 47 * stored, time, position);
      c.restore();
    }
    // A new star enters the launcher from behind its copper mouth.
    const loaded = ease(between(state.dockProgress, 0.35, 0.86));
    if (loaded > 0) {
      goldStar(c, mouth[0] - 8 * (1 - loaded), mouth[1] + 6 * (1 - loaded), 13.7 * loaded, 0);
    }
  } else if (id === 'retry') {
    // This is a replay of a labeled example: an outline marks its remembered answer.
    const pt = flyPoint(mouth, actual, planeY, flight);
    if (!landed) {
      c.save();
      c.setLineDash([3, 4]);
      line(
        c,
        Array.from({ length: 11 }, (_, i) =>
          flyPoint(mouth, actual, planeY, Math.max(0, flight - 0.21 + i * 0.021))
        ),
        '#f7d998',
        1.3
      );
      c.restore();
      knownStar(c, ...pt);
    } else {
      const yy = planeY - 21;
      c.save();
      c.setLineDash([2, 3]);
      line(
        c,
        [
          [actual, yy + 12],
          [actual, floor + 2]
        ],
        amber,
        1.3
      );
      c.restore();
      knownStar(c, actual, yy);
      line(
        c,
        [
          [actual + 5, yy - 9],
          [actual + 14, yy - 22]
        ],
        cream,
        1
      );
      pin(c, 'KNOWN SPOT', actual + 27, yy - 29, amber);
      line(
        c,
        [
          [position, planeY - 1],
          [position, floor + 7]
        ],
        mint,
        1.2
      );
      poly(
        c,
        [
          [position, planeY + 3],
          [position - 3, planeY - 3],
          [position + 3, planeY - 3]
        ],
        mint
      );
      line(
        c,
        [
          [actual, floor],
          [actual, floor + 9]
        ],
        amber,
        1.3
      );
      arrow(c, position, floor + 7, actual, cream);
      pin(c, 'NEW AIM', position - 17, floor + 21, mint);
    }
  } else if (landed) {
    // Preserve the actual landing x after the star touches the observation plane.
    const after =
      id === 'hook'
        ? time - clock('miss')
        : id === 'example'
          ? time - clock('label')
          : id === 'retry'
            ? time - clock('closer')
            : state.phase === 'compare'
              ? f * 0.25
              : 0.26;
    const drop = ease(clamp(Math.max(0, after) * 4.8)),
      posY = mix(planeY, resting, drop) - 8 * Math.sin(drop * Math.PI);
    goldStar(c, actual, posY, 13.7, time, true);
    if (impact > 0) contactBurst(c, actual, posY, 8, 1 - impact);
    if (id === 'example') {
      line(
        c,
        [
          [actual + 2, posY - 12],
          [actual + 13, posY - 28],
          [actual + 24, posY - 28]
        ],
        cream,
        1.4
      );
      pin(c, 'LANDED HERE', actual + 22, posY - 38, amber);
    }
  } else {
    const pt = throwStar(c, mouth, actual, planeY, flight, time);
    if (id === 'example' && flight < 0.65) {
      const xx = pt[0] + 12,
        yy = pt[1] - 26;
      line(
        c,
        [
          [pt[0] + 4, pt[1] - 8],
          [xx, yy + 7]
        ],
        cream,
        1
      );
      pin(c, 'SPEED ' + readNumber(e.speed), xx, yy, amber);
    }
    if (flight < 0.15 && flight > 0) contactBurst(c, mouth[0], mouth[1], 7, flight / 0.15);
    if (id === 'test' && time >= clock('rest')) sheen(c, pt[0] + 8, pt[1] - 7, 4, cream);
  }
  if ((id === 'hook' && landed) || id === 'compare') {
    const progress =
      id === 'compare'
        ? ease(between(time, clock('gap') - 0.2, clock('gap') + 0.17))
        : ease((time - clock('miss')) / 0.24);
    const y = 417;
    line(
      c,
      [
        [guess, 409],
        [guess, y + 3]
      ],
      mint,
      1.4
    );
    line(
      c,
      [
        [actual, 409],
        [actual, y + 3]
      ],
      amber,
      1.4
    );
    if (progress > 0.03) arrow(c, guess, y, mix(guess, actual, progress), '#f2a36c');
    if (id === 'compare') {
      pin(c, 'GUESS ' + pct(e.guess), guess, 435, mint);
      pin(c, 'LANDED ' + pct(e.actual), actual, 435, amber);
    }
  }
  if (id === 'train' && phase !== 'predict') {
    const y = 424;
    line(
      c,
      [
        [guess, 409],
        [guess, y + 3]
      ],
      mint,
      1.4
    );
    line(
      c,
      [
        [actual, 409],
        [actual, y + 3]
      ],
      amber,
      1.4
    );
    arrow(c, guess, y, actual, phase === 'update' ? mint : '#f9b66a');
  }
  if (id === 'test' && time > clock('aim')) {
    line(
      c,
      [
        [guess - 10, 407],
        [guess + 10, 407]
      ],
      mint,
      2.4
    );
    sheen(c, guess, 408, 3, mint);
  }
  c.restore();
  if (id === 'example')
    stripCard(
      c,
      [
        { label: 'INPUT SPEED', value: readNumber(e.speed), color: amber },
        { label: 'DISTANCE ALONG TRACK', value: landed ? pct(e.actual) : '…', color: mint }
      ],
      484
    );
  if (id === 'compare' && time >= clock('gap')) {
    const distance = Math.abs(e.error), fraction = readNumber(distance);
    const equation = fraction + ' × ' + fraction + ' = ' + readNumber(e.loss);
    c.font = '16px Bevan, sans-serif';
    const minWidth = Math.ceil(c.measureText(equation).width) + 18;
    stripCard(
      c,
      [
        { label: 'MISS DISTANCE', value: pct(distance), color: '#ffc78d' },
        { label: 'SQUARED LOSS', value: equation, minWidth, color: cream }
      ],
      502
    );
  }
  if (id === 'retry')
    stripCard(
      c,
      [
        { label: 'PREVIOUS MISS', value: pct(Math.abs(e.error)), color: '#dfb38c' },
        { label: 'NEW MISS', value: landed ? pct(Math.abs(e.nextGuess - e.actual)) : '…', color: mint }
      ],
      502
    );
  if (id === 'train') {
    const stage = phase === 'predict' ? 'GUESS' : phase === 'compare' ? 'CHECK' : 'ADJUST';
    const b = phase === 'update' ? mix(e.before.bias, e.after.bias, ease(f)) : e.before.bias,
      g = phase === 'update' ? mix(e.before.gain, e.after.gain, ease(f)) : e.before.gain;
    stripCard(
      c,
      [
        { label: 'STEP ' + e.iteration, value: stage, color: phase === 'update' ? mint : amber },
        { label: 'START', value: readNumber(b) },
        { label: 'SPEED WEIGHT', value: readNumber(g) }
      ],
      494
    );
  }
  if (id === 'test' || id === 'catch') {
    c.font = 'bold 12px Barlow, sans-serif';
    const legend = 'POSITION ALONG THE TRACK',
      w = c.measureText(legend).width + 20;
    poly(c, box((W - w) / 2, 476, w, 20, 3), '#263849', '#af9d80', 1);
    word(c, legend, 180, 486, 12, cream, 'center');
    stripCard(
      c,
      [
        { label: 'NEW SPEED', value: readNumber(e.speed), color: amber },
        { label: 'GUESS · TRACK', value: time >= clock('aim') ? pct(e.guess) : '…', color: mint },
        { label: 'LANDING · TRACK', value: caught ? pct(e.actual) : '…' }
      ],
      497
    );
  }
}
export async function createModelTraining(plan) {
  const assets = await Promise.all(
    ['rover', 'launcher', 'console', 'range'].map(async (key) => {
      try {
        return [
          key,
          await loadImage(fileURLToPath(new URL('./assets/model-training-' + key + '.png', import.meta.url)))
        ];
      } catch {
        return [key, null];
      }
    })
  );
  const art = Object.fromEntries(assets),
    scenery = painterBackdrop(),
    timeline = trainingTimeline(plan);
  const canvas = createCanvas(W, H),
    c = canvas.getContext('2d');
  const clock = (event, index = 0) =>
    timeline.cues.find((cue) => cue.event === event && cue.index === index)?.at ?? 0;
  return (out, _scene, _index, _progress, _local, time, openingTitle) => {
    let state = trainingShotAt(timeline, time);
    if (state.shot.id === 'loop') {
      const { startFrame, endFrame } = state.shot;
      const length = endFrame - startFrame;
      const openingHold = Math.max(1, Math.min(7, Math.round(length / 3)));
      const returnFrames = Math.max(1, length - openingHold);
      const localFrame = Math.floor(time * timeline.fps + 1e-7) - startFrame;
      if (localFrame >= returnFrames) {
        // Reuse the exact edited opening, including title, HUD and all component poses.
        time = 0;
        state = trainingShotAt(timeline, time);
      } else {
        state.dockProgress = ease(localFrame / Math.max(1, returnFrames - 1));
      }
    }
    const { shot } = state;
    c.save();
    c.imageSmoothingEnabled = false;
    c.lineJoin = 'bevel';
    c.lineCap = 'butt';
    if (['adjust', 'predict'].includes(shot.id)) cabinet(c, art, state, time, clock);
    else playScene(c, art, scenery, state, time, timeline, clock);
    bigPlate(
      c,
      shot.id === 'hook' ? (openingTitle ?? plan.title ?? shot.headline) : shot.headline,
      shot.detail
    );
    titleHud(c, state, timeline);
    c.restore();
    out.save();
    out.imageSmoothingEnabled = false;
    out.drawImage(canvas, 0, 0, out.canvas.width, out.canvas.height);
    out.restore();
  };
}
function calculation(c, speed, bias, gain, active, oldGuess) {
  const y = 469;
  poly(c, box(22, y + 3, 316, 86, 5), '#101624');
  poly(c, box(21, y, 318, 86, 5), '#1d303d', '#b49869', 1.4);
  line(
    c,
    [
      [27, y + 3],
      [333, y + 3]
    ],
    '#526b68',
    1
  );
  bolt(c, 29, y + 9, 1.8);
  bolt(c, 330, y + 76, 1.8);
  const result = bias + speed * gain;
  const cols = [
    { x: 58, tag: 'SPEED', n: readNumber(speed), t: amber },
    { x: 136, tag: 'WEIGHT', n: readNumber(gain), t: mint },
    { x: 212, tag: 'START', n: readNumber(bias), t: amber },
    { x: 296, tag: 'GUESS', n: active === 'result' || oldGuess !== null ? readNumber(result) : '…', t: mint }
  ];
  for (const [i, col] of cols.entries()) {
    word(c, col.tag, col.x, y + 15, 11, '#decaaa', 'center');
    word(c, col.n, col.x, y + 39, 20, col.t, 'center', 'Bevan');
    if (i < 3) word(c, ['×', '+', '='][i], col.x + 40, y + 38, 17, '#e8dbc2', 'center');
  }
  const bx = 42,
    len = 273,
    by = y + 69;
  rect(c, bx, by, len, 4, '#687a79');
  rect(c, bx, by + 3, len, 3, '#101c2d');
  for (let i = 0; i <= 10; i++) rect(c, bx + (i * len) / 10, by - 2, 1, i % 5 ? 4 : 7, '#a2b5a1');
  if (oldGuess !== null) {
    const x1 = bx + oldGuess * len;
    ellipse(c, x1, by + 1, 3.1, 3.1, '#333d41', '#b8a17d', 1);
  }
  if (active === 'result' || oldGuess !== null) {
    const dest = bx + result * len;
    poly(
      c,
      [
        [dest - 4, by - 10],
        [dest + 4, by - 10],
        [dest + 4, by - 5],
        [dest, by],
        [dest - 4, by - 5]
      ],
      mint,
      ink,
      1
    );
    ellipse(c, dest, by + 1, 2.4, 2.4, mint);
  }
  const from = active === 'input' ? 40 : active === 'multiply' ? 59 : active === 'add' ? 137 : 215;
  const to = active === 'input' ? 62 : active === 'multiply' ? 137 : active === 'add' ? 213 : 295;
  line(
    c,
    [
      [from, y + 53],
      [to, y + 53]
    ],
    active === 'result' ? mint : '#d5ae6b',
    2
  );
  poly(
    c,
    [
      [to + 2, y + 53],
      [to - 4, y + 50],
      [to - 4, y + 56]
    ],
    active === 'result' ? mint : amber
  );
}
