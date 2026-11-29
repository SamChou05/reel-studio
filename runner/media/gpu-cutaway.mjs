import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { createCueSheet, VIDEO_FPS } from './editor-cues.mjs';

// Each component lives in millimetre-like coordinates on one board. The same projection
// that moves the cooler renders the buried die, its copper interconnect, and the outbound port.
const W = 240,
  H = 426,
  TAU = 2 * Math.PI;
const ink = '#22192c',
  deep = '#30243d',
  rust = '#aa6046',
  copper = '#d88750',
  gold = '#fcbf67',
  cream = '#ffedb6';
const violet = '#5f557b',
  steel = '#9293a4',
  pale = '#c9c6bb',
  pcb = '#346c62',
  teal = '#62b4a6',
  ice = '#a3f4cb';
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)),
  mix = (a, b, t) => a + (b - a) * t;
const ease = (x) => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
function poly(c, points, fill, stroke = ink, w = 1) {
  c.beginPath();
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (i) c.lineTo(Math.round(x), Math.round(y));
    else c.moveTo(Math.round(x), Math.round(y));
  }
  c.closePath();
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = w;
    c.lineJoin = 'round';
    c.stroke();
  }
}
function line(c, points, color, width = 1) {
  c.beginPath();
  points.forEach(([x, y], i) =>
    i ? c.lineTo(Math.round(x), Math.round(y)) : c.moveTo(Math.round(x), Math.round(y))
  );
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineJoin = 'bevel';
  c.lineCap = 'butt';
  c.stroke();
}
function box(c, x, y, w, h, color) {
  c.fillStyle = color;
  c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}
function label(c, word, x, y, size, color, align = 'left') {
  c.font = 'bold ' + size + 'px Barlow, Arial, sans-serif';
  c.textBaseline = 'middle';
  c.textAlign = align;
  c.fillStyle = color;
  c.fillText(word, x, y);
}
function chamfer(x, y, w, h, r) {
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
function interp(points, t) {
  let j = 1;
  while (j < points.length - 1 && points[j][0] < t) j++;
  const [a, b] = [points[j - 1], points[j]],
    u = ease((t - a[0]) / Math.max(0.001, b[0] - a[0]));
  return a.slice(1).map((v, i) => mix(v, b[i + 1], u));
}

function workbench() {
  const im = createCanvas(W, H),
    c = im.getContext('2d');
  box(c, 0, 0, W, H, '#61435f');
  const wall = c.createLinearGradient(0, 0, 180, 260);
  wall.addColorStop(0, '#c59678');
  wall.addColorStop(0.44, '#8e6471');
  wall.addColorStop(1, '#493e5b');
  c.fillStyle = wall;
  c.fillRect(0, 0, W, 260);
  // Workshop plaster, pegboard, shelving and the open chassis continue to the frame edges.
  for (let y = 13; y < 235; y += 7)
    for (let x = 2; x < W; x += 9) {
      if ((x * 3 + y) % 13 < 5) box(c, x, y, 2, 1, '#946f77');
    }
  poly(
    c,
    [
      [0, 0],
      [64, 0],
      [0, 142]
    ],
    '#d7ad83',
    null
  );
  poly(
    c,
    [
      [27, 0],
      [49, 0],
      [0, 96],
      [0, 75]
    ],
    '#e1be88',
    null
  );
  box(c, 9, 46, 91, 101, '#705869');
  box(c, 12, 49, 85, 94, '#a27c78');
  for (let y = 54; y < 144; y += 8)
    for (let x = 17; x < 96; x += 8) {
      box(c, x, y, 2, 2, '#594657');
      box(c, x + 1, y + 2, 2, 1, '#c59b87');
    }
  for (let i = 0; i < 4; i++) {
    const x = 20 + i * 13,
      y = 72 + (i % 2) * 11;
    line(
      c,
      [
        [x, y],
        [x, y + 30]
      ],
      ink,
      5
    );
    line(
      c,
      [
        [x - 1, y],
        [x - 1, y + 23]
      ],
      steel,
      2
    );
    box(c, x - 3, y + 22, 7, 14, i % 2 ? copper : violet);
  }
  poly(
    c,
    [
      [147, 38],
      [237, 23],
      [249, 30],
      [249, 47],
      [147, 61]
    ],
    '#796575'
  );
  line(
    c,
    [
      [148, 53],
      [240, 38]
    ],
    gold,
    2
  );
  for (let i = 0; i < 5; i++) {
    const x = 153 + i * 13,
      y = 38 - i * 2;
    box(c, x, y - 13, 9, 15, ['#65597c', '#c68a6b', '#769590'][i % 3]);
    box(c, x + 2, y - 12, 2, 10, '#e0bb94');
  }
  // Articulated lamp: its shade casts a warm polygon over the working surface.
  line(
    c,
    [
      [-5, 15],
      [29, 24],
      [61, 50],
      [79, 52]
    ],
    ink,
    7
  );
  line(
    c,
    [
      [-5, 13],
      [29, 22],
      [62, 48],
      [80, 51]
    ],
    steel,
    3
  );
  poly(
    c,
    [
      [61, 49],
      [79, 40],
      [94, 45],
      [99, 59],
      [65, 71],
      [57, 63]
    ],
    '#625875'
  );
  line(
    c,
    [
      [60, 64],
      [95, 52]
    ],
    gold,
    3
  );
  poly(
    c,
    [
      [58, 67],
      [99, 54],
      [169, 211],
      [9, 240]
    ],
    'rgba(255,218,165,.16)',
    null
  );
  poly(
    c,
    [
      [186, 134],
      [237, 126],
      [251, 133],
      [250, 263],
      [187, 278]
    ],
    deep
  );
  poly(
    c,
    [
      [192, 141],
      [233, 135],
      [234, 251],
      [192, 263]
    ],
    '#594d66'
  );
  for (let y = 152; y < 220; y += 6)
    line(
      c,
      [
        [197, y],
        [230, y - 5]
      ],
      '#393346',
      2
    );
  poly(
    c,
    [
      [0, 234],
      [240, 199],
      [240, 426],
      [0, 426]
    ],
    '#92715c'
  );
  for (let i = 0; i < 40; i++) {
    const y = 233 + i * 5;
    line(
      c,
      [
        [0, y],
        [73, y - 11],
        [151, y - 20],
        [240, y - 34]
      ],
      i % 3 ? '#987761' : '#6f5860',
      1
    );
  }
  poly(
    c,
    [
      [5, 269],
      [170, 239],
      [245, 292],
      [245, 360],
      [43, 407],
      [-12, 368]
    ],
    '#476c69',
    deep,
    2
  );
  for (let i = -80; i < 290; i += 13)
    line(
      c,
      [
        [i, 265],
        [i + 100, 397]
      ],
      '#557773'
    );
  for (let i = 0; i < 10; i++) {
    const y = 269 + 13 * i;
    line(
      c,
      [
        [0, y],
        [240, y - 40]
      ],
      '#64827b'
    );
  }
  // Loose screws and insulated handles give scale and a stable foreground layer.
  poly(
    c,
    [
      [178, 381],
      [187, 368],
      [217, 357],
      [236, 358],
      [231, 365],
      [203, 375],
      [193, 391]
    ],
    '#493745',
    ink,
    2
  );
  line(
    c,
    [
      [192, 375],
      [230, 361]
    ],
    copper,
    3
  );
  for (const [x, y] of [
    [24, 393],
    [34, 388],
    [15, 381],
    [223, 335]
  ]) {
    box(c, x - 2, y - 1, 6, 4, deep);
    line(
      c,
      [
        [x - 2, y],
        [x + 2, y]
      ],
      pale,
      1
    );
  }
  return im;
}

function screenMovie(c, t) {
  const w = 104,
    h = 59;
  box(c, 0, 0, w, h, '#b6c4aa');
  for (const [y, color] of [
    [5, '#f5cc8c'],
    [18, '#eba773'],
    [29, '#c27e78']
  ])
    box(c, 0, y, w, 13, color);
  for (let y = -6; y <= 6; y++) {
    const span = Math.floor(Math.sqrt(36 - y * y));
    box(c, 74 - span, 15 + y, span * 2, 1, cream);
  }
  for (let j = 0; j < 3; j++) {
    const peaks = [
      [0, 38],
      [11, 32],
      [18, 35],
      [33, 20],
      [44, 31],
      [52, 27],
      [67, 36],
      [80, 23],
      [92, 34],
      [104, 26]
    ];
    poly(
      c,
      [...peaks.map(([x, y]) => [x, y + j * 7]), [104, 59], [0, 59]],
      ['#8f7083', '#705a77', '#3d405f'][j],
      null
    );
  }
  const roverX = 12 + ((t * 11) % 70),
    roverY = 42 - Math.round(roverX * 0.13);
  line(
    c,
    [
      [0, 43],
      [104, 28]
    ],
    '#393951',
    2
  );
  line(
    c,
    [
      [0, 42],
      [104, 27]
    ],
    '#dfb072'
  );
  // A suspended alpine gondola, with a cable grip, sloping roof, distinct windows and a chamfered underbody.
  box(c, roverX - 2, roverY - 1, 5, 2, '#2e3147');
  line(
    c,
    [
      [roverX + 1, roverY],
      [roverX + 4, roverY + 3],
      [roverX + 2, roverY + 5]
    ],
    ink,
    1
  );
  poly(
    c,
    [
      [roverX - 7, roverY + 5],
      [roverX + 5, roverY + 4],
      [roverX + 9, roverY + 7],
      [roverX + 8, roverY + 13],
      [roverX + 5, roverY + 15],
      [roverX - 6, roverY + 15],
      [roverX - 9, roverY + 12],
      [roverX - 9, roverY + 7]
    ],
    '#bd6245',
    ink,
    1
  );
  line(
    c,
    [
      [roverX - 7, roverY + 6],
      [roverX + 5, roverY + 5],
      [roverX + 7, roverY + 7]
    ],
    cream,
    1
  );
  box(c, roverX - 7, roverY + 7, 5, 4, '#b2ddd0');
  box(c, roverX - 1, roverY + 7, 4, 4, '#85b8ba');
  box(c, roverX + 4, roverY + 7, 3, 4, '#626e89');
  box(c, roverX - 7, roverY + 9, 2, 2, '#5f606e');
  box(c, roverX, roverY + 9, 2, 2, '#4a5264');
  line(
    c,
    [
      [roverX - 8, roverY + 12],
      [roverX + 6, roverY + 12]
    ],
    gold,
    1
  );
  box(c, roverX - 4, roverY + 15, 8, 1, '#403747');
  for (let j = 0; j < 10; j++) {
    const x = j * 12 + (j % 3) * 2,
      y = 52 + (j % 2) * 3;
    poly(
      c,
      [
        [x - 5, 59],
        [x, y - 4],
        [x + 5, 59]
      ],
      '#21394b',
      null
    );
  }
}
function monitor(c, movie, x, y, w, progress, time, hook = 0) {
  const h = w * 0.62;
  c.save();
  c.translate(x, y);
  c.transform(1, -0.04, 0.03, 1, 0, 0);
  poly(
    c,
    [
      [w * 0.43, h - 1],
      [w * 0.56, h - 1],
      [w * 0.58, h + 10],
      [w * 0.7, h + 13],
      [w * 0.69, h + 15],
      [w * 0.28, h + 15],
      [w * 0.3, h + 12],
      [w * 0.42, h + 10]
    ],
    '#514b5e',
    ink,
    2
  );
  poly(c, chamfer(0, 0, w, h, 3), '#555160', ink, 2);
  poly(c, chamfer(3, 3, w - 6, h - 6, 2), '#171b2c', ink, 1);
  box(c, 6, 6, w - 12, h - 14, '#283a4b');
  if (progress > 0) {
    c.save();
    c.beginPath();
    c.rect(6, 5, (w - 12) * progress, h - 12);
    c.clip();
    c.drawImage(movie, 6, 5, w - 12, h - 12);
    c.restore();
    if (progress < 1)
      line(
        c,
        [
          [5 + (w - 12) * progress, 6],
          [5 + (w - 12) * progress, h - 8]
        ],
        ice
      );
  } else {
    // The old frame remains faintly on the glass. A brief new raster row is the opening question.
    c.save();
    c.globalAlpha = 0.34;
    c.drawImage(movie, 6, 5, w - 12, h - 12);
    c.restore();
    if (hook > 0) {
      const sy = Math.round(h * 0.5);
      box(c, 6, sy, w - 12, 2, '#8cc3ad');
      box(c, w * 0.36, sy - 2, Math.max(3, w * 0.08), 5, '#ebc48d');
    }
    line(
      c,
      [
        [8, h - 11],
        [w - 10, h - 11]
      ],
      '#394e58'
    );
  }

  box(c, w - 12, h - 4, 4, 1, progress ? ice : copper);
  c.restore();
}

function projector(camera) {
  const [fx, fy, fz, scale, yaw, elevation, anchor] = camera,
    co = Math.cos(yaw),
    si = Math.sin(yaw),
    up = Math.sin(elevation),
    zRatio = Math.cos(elevation);
  return {
    scale,
    depth: ([x, y]) => x * si + y * co,
    at(x, y, z = 0) {
      x -= fx;
      y -= fy;
      return [120 + scale * (x * co - y * si), anchor + scale * ((x * si + y * co) * up - (z - fz) * zRatio)];
    }
  };
}
function face(c, cam, v, z, color, stroke = ink, w = 1) {
  poly(
    c,
    v.map(([x, y]) => cam.at(x, y, z)),
    color,
    stroke,
    w
  );
}
function volume(c, cam, v, z, h, top, front, side, edge = ink) {
  const segments = v
    .map((a, i) => [a, v[(i + 1) % v.length]])
    .sort(([a, b], [d, e]) => cam.depth(a) + cam.depth(b) - cam.depth(d) - cam.depth(e));
  for (const [a, b] of segments)
    poly(
      c,
      [cam.at(...a, z), cam.at(...b, z), cam.at(...b, z + h), cam.at(...a, z + h)],
      Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1]) ? front : side,
      edge,
      1
    );
  face(c, cam, v, z + h, top, edge, 1);
}
function lead(c, cam, verts, z, color, width = 1) {
  line(
    c,
    verts.map(([x, y]) => cam.at(x, y, z)),
    color,
    width
  );
}
function disc(c, cam, x, y, z, r, fill, stroke = ink, width = 1) {
  const circle = Array.from({ length: 32 }, (_, i) => [
    x + r * Math.cos((i * TAU) / 32),
    y + r * Math.sin((i * TAU) / 32)
  ]);
  face(c, cam, circle, z, fill, stroke, width);
}
function nut(c, cam, x, y, z, r = 2.5) {
  disc(c, cam, x, y, z, r, '#7f8590');
  disc(c, cam, x, y, z, r * 0.6, '#b2b4ab', null);
  lead(
    c,
    cam,
    [
      [x - r * 0.55, y + r * 0.3],
      [x + r * 0.55, y - r * 0.3]
    ],
    z + 0.1,
    deep,
    1
  );
}
function fan(c, cam, x, y, z, t, r) {
  disc(c, cam, x, y, z, r + 3.1, '#b78763', ink, 2);
  disc(c, cam, x, y, z + 0.1, r + 1, '#655a67', ink, 1);
  disc(c, cam, x, y, z + 0.2, r, '#242335');
  for (let i = 0; i < 8; i++) {
    const a = t + (i * TAU) / 8,
      point = (rad, off) => [x + rad * Math.cos(a + off), y + rad * Math.sin(a + off)];
    const blade = [
      point(4, -0.12),
      point(r * 0.77, -0.22),
      point(r * 0.97, -0.05),
      point(r * 0.96, 0.19),
      point(r * 0.71, 0.32),
      point(r * 0.3, 0.24)
    ];
    face(c, cam, blade, z + 0.4, i % 2 ? '#77849a' : '#688295', ink, 1);
    lead(
      c,
      cam,
      [point(r * 0.39, 0.2), point(r * 0.7, 0.22), point(r * 0.89, 0.07)],
      z + 0.5,
      '#b3c4be',
      Math.max(1, cam.scale * 0.65)
    );
  }
  disc(c, cam, x, y, z + 1.0, 5.8, '#3e4152', ink);
  disc(c, cam, x, y, z + 1.2, 3.5, '#c3875b', ink);
  disc(c, cam, x - 0.7, y - 0.5, z + 1.3, 1.4, cream, null);
}
const route = [
  [-54, 7],
  [-43, 7],
  [-37, 1],
  [-30, 1],
  [-23, -6],
  [-15, -6],
  [-10, -1],
  [1, -1],
  [7, 3],
  [18, 3],
  [26, 8],
  [39, 8],
  [49, 10],
  [56, 17],
  [66, 17],
  [72, 23],
  [88, 23]
];
function onPath(points, u) {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  let d = clamp(u) * lengths.reduce((s, v) => s + v, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (d <= lengths[i] || i === lengths.length - 1) {
      const t = d / (lengths[i] || 1);
      return [mix(points[i][0], points[i + 1][0], t), mix(points[i][1], points[i + 1][1], t)];
    }
    d -= lengths[i];
  }
}
function charge(c, cam, r, u, z, color, scale = 1) {
  for (let i = 4; i >= 0; i--) {
    const p = onPath(r, u - i * 0.012),
      pos = cam.at(...p, z);
    const radius = Math.max(1, Math.min(10, cam.scale * scale * (1.35 - i * 0.2)));
    box(
      c,
      pos[0] - radius,
      pos[1] - radius,
      radius * 2,
      radius * 2,
      i === 0 ? cream : i === 1 ? color : i === 2 ? copper : rust
    );
  }
}
function memory(c, cam, x, y, lit) {
  const v = chamfer(x, y, 17, 12, 1.8);
  for (let j = 0; j < 7; j++) {
    for (const yy of [y - 0.9, y + 11.9])
      lead(
        c,
        cam,
        [
          [x + 2 + j * 2, yy],
          [x + 2 + j * 2, yy + (yy < y ? -1.8 : 1.8)]
        ],
        3,
        pale,
        Math.max(1, cam.scale * 0.63)
      );
  }
  volume(c, cam, v, 3, 2.6, lit ? '#6f7683' : '#494956', '#353241', '#272939');
  lead(
    c,
    cam,
    [
      [x + 2, y + 2],
      [x + 14, y + 2]
    ],
    6,
    lit ? ice : '#a39a97',
    Math.max(1, cam.scale * 0.56)
  );
  for (let j = 0; j < 3; j++)
    lead(
      c,
      cam,
      [
        [x + 3, y + 4 + j * 1.8],
        [x + 11 - j * 1.4, y + 4 + j * 1.8]
      ],
      6,
      '#8e8890',
      Math.max(0.8, cam.scale * 0.26)
    );
  disc(c, cam, x + 14, y + 9, 6, 0.85, lit ? ice : copper, null);
}
function silicon(c, cam, state) {
  volume(c, cam, chamfer(-24, -20, 55, 42, 5), 2.5, 2.3, '#648878', '#465f56', deep);
  for (let x = -21; x < 28; x += 3) {
    lead(
      c,
      cam,
      [
        [x, -20],
        [x, -18]
      ],
      5,
      gold,
      1
    );
    lead(
      c,
      cam,
      [
        [x, 19],
        [x, 21]
      ],
      5,
      gold,
      1
    );
  }
  volume(c, cam, chamfer(-18, -15, 43, 31, 2), 4.9, 2.4, '#baa489', '#786877', '#53495f');
  face(c, cam, chamfer(-16, -13, 39, 27, 1), 7.5, '#537577', '#e8cda0', Math.max(1, cam.scale * 0.35));
  // Individual execution slices share the same metal bus on one die; gates are visible only as the lens approaches it.
  for (let row = 0; row < 4; row++) {
    const y = -11 + row * 6.2;
    face(c, cam, chamfer(-14, y, 35, 4.9, 0.6), 7.7, '#3c505f', '#758587', Math.max(0.35, cam.scale * 0.12));
    const active = state.compute > 0;
    for (let col = 0; col < 9; col++) {
      const x = -13 + col * 3.7;
      face(
        c,
        cam,
        [
          [x, y + 0.6],
          [x + 2.6, y + 0.6],
          [x + 2.6, y + 3.9],
          [x, y + 3.9]
        ],
        7.8,
        active ? (col % 3 ? '#7bada0' : '#c18d5c') : col % 3 ? '#617f7c' : '#ad8367',
        null
      );
      for (let k = 0; k < 3; k++)
        lead(
          c,
          cam,
          [
            [x + 0.25, y + 1 + k],
            [x + 1.9, y + 1 + k]
          ],
          7.85,
          col % 3 ? '#adc1a4' : '#dfad75',
          Math.max(0.35, cam.scale * 0.1)
        );
    }
    const corridor = [
      [-17, y + 2.3],
      [-10, y + 2.3],
      [-8, y + 3.8],
      [3, y + 3.8],
      [5, y + 1.5],
      [13, y + 1.5],
      [16, y + 2.3],
      [23, y + 2.3]
    ];
    if (active) {
      lead(c, cam, corridor, 8, state.compute > 0.7 ? ice : teal, Math.max(0.6, cam.scale * 0.34));
      charge(c, cam, corridor, state.charge, 8.3, state.compute > 0.5 ? ice : gold, 0.72);
    }
  }
}
// An exploded section of two interconnect layers. The highlighted through-vias connect the
// copper traces to the shader below; the physical layers are spread apart for the close-up.
function waferSection(c, cam, state) {
  if (state.section < 0.01) return;
  const spacing = state.section * 3.0;
  for (let k = 0; k < 2; k++) {
    const z = 8.2 + (k + 1) * spacing,
      y = -14 + 2.2 * k,
      x = -15 + k * 0.8;
    volume(
      c,
      cam,
      [
        [x, y],
        [21, y],
        [23, y + 2],
        [21, y + 11],
        [x + 2, y + 11],
        [x, y + 8]
      ],
      z,
      0.55,
      '#534b68',
      '#6d6179',
      '#443b55',
      '#3b354c'
    );
    for (let j = 0; j < 4; j++) {
      const yy = y + 1.1 + j * 2.3;
      const metal = k
        ? [
            [x + 1, yy],
            [x + 7, yy],
            [x + 10, yy + 2],
            [x + 19, yy + 2],
            [x + 22, yy],
            [x + 35, yy]
          ]
        : [
            [x + 1, yy],
            [x + 12, yy],
            [x + 14, yy - 1.4],
            [x + 24, yy - 1.4],
            [x + 27, yy],
            [x + 34, yy]
          ];
      lead(c, cam, metal, z + 0.7, j === 1 ? gold : copper, Math.max(1.3, cam.scale * 0.45));
      if (j === 1) charge(c, cam, metal, (state.charge + 0.12 * k) % 1, z + 1, ice, 0.6);
      const pin = metal[3];
      line(c, [cam.at(...pin, 8), cam.at(...pin, z)], '#a79b91', Math.max(1, cam.scale * 0.35));
      disc(c, cam, ...pin, z + 0.8, 0.65, cream, deep, 0.6);
    }
  }
}

function circuit(c, cam, state) {
  const outline = [
    [-90, -25],
    [-84, -32],
    [70, -32],
    [82, -22],
    [88, -15],
    [88, 26],
    [77, 32],
    [34, 32],
    [33, 36],
    [8, 36],
    [6, 32],
    [-78, 32],
    [-90, 21]
  ];
  volume(c, cam, outline, 0, 2.6, pcb, '#2f4c4e', '#344b50', ink);
  lead(
    c,
    cam,
    [
      [-84, -29],
      [67, -29],
      [79, -18]
    ],
    2.7,
    '#7e9980',
    Math.max(1, cam.scale * 0.55)
  );
  // Copper paths collect at the memory and enter the die along the same visible route as the signal.
  for (let i = 0; i < 18; i++) {
    const y = -25 + i * 3;
    const lx = -83 + (i % 4) * 2;
    const points = [
      [lx, y],
      [lx + 14, y],
      [-63 + (i % 5), y + 5],
      [-45 + (i % 12), y + 5],
      [-32 + (i % 7), y - 2],
      [-15, y - 2]
    ];
    lead(c, cam, points, 2.8, i % 3 ? '#659184' : '#b99c67', Math.max(0.55, cam.scale * 0.19));
    const right = points.map(([x, y]) => [-x + 1, -y + 1]);
    lead(c, cam, right, 2.8, i % 3 ? '#5c8c80' : '#b69b70', Math.max(0.55, cam.scale * 0.18));
  }
  for (let i = 0; i < 7; i++) {
    const stripe = route.map(([x, y]) => [x, y + (i - 3) * 1.1]);
    lead(c, cam, stripe, 3.05, i % 2 ? '#c5a46c' : '#876e50', Math.max(0.5, cam.scale * 0.2));
  }
  for (let i = 0; i < 35; i++) {
    const x = -80 + ((i * 31) % 156),
      y = -25 + ((i * 19) % 51);
    if (x > -28 && x < 33 && Math.abs(y) < 21) continue;
    const shape = chamfer(x, y, 2.8, 1.1, 0.21);
    face(c, cam, shape, 3, i % 3 ? '#a19383' : '#ddbc82', null);
  }
  for (const x of [-72, -49, -27, 44, 64])
    for (const y of [-19, 14]) memory(c, cam, x, y, state.signal > 0 && x === -49);
  for (const x of [-85, 77]) for (const y of [-20, 20]) nut(c, cam, x, y, 3, 2.4);
  memory(c, cam, -63, 1, state.signal > 0);
  silicon(c, cam, state);
  waferSection(c, cam, state);
  if (state.signal > 0 && state.signal < 1) {
    if (state.lens > 0) {
      const sub = Array.from({ length: 14 }, (_, i) =>
        onPath(route, clamp(state.signal - 0.065 + 0.008 * i))
      );
      lead(c, cam, sub, 8.75, ink, Math.max(2, cam.scale * 1.15));
      lead(c, cam, sub, 8.8, ice, Math.max(2, cam.scale * 0.67));
    }
    charge(c, cam, route, state.signal, 9, ice, 1 + state.lens * 0.44);
  }
  // Gold edge fingers, rear display sockets and auxiliary power header preserve the card's silhouette at every angle.
  volume(
    c,
    cam,
    [
      [-37, 31],
      [26, 31],
      [26, 39],
      [-37, 39]
    ],
    0,
    1.5,
    '#966a43',
    '#5b453d',
    ink
  );
  for (let x = -35; x < 25; x += 3)
    face(
      c,
      cam,
      [
        [x, 32],
        [x + 2, 32],
        [x + 2, 38],
        [x, 38]
      ],
      1.6,
      gold,
      null
    );
  volume(c, cam, chamfer(-91, -34, 6, 71, 1.5), 0, 13.6, '#bbb1a0', '#736b77', '#625b6b');
  for (let i = 0; i < 3; i++) {
    const y = -25 + 17 * i;
    volume(c, cam, chamfer(-90, y, 13, 13, 1.4), 3, 8, '#a99d95', '#55515e', '#696374');
    face(c, cam, chamfer(-88, y + 2, 8, 8, 1.2), 11.3, '#3d3a4e', '#736974');
  }
  // DisplayPort plug, its metal collar and molded rubber strain relief lead into the black display cable.
  volume(c, cam, chamfer(-103, -12, 16, 10, 1.2), 5, 5, '#acb3ac', '#727481', '#615d70');
  volume(c, cam, chamfer(-116, -14, 17, 14, 2.5), 4.3, 7, '#565065', '#413848', '#302637');
  for (let k = 0; k < 4; k++)
    lead(
      c,
      cam,
      [
        [-114 + 3 * k, -11],
        [-114 + 3 * k, -2]
      ],
      11.4,
      '#8b7b87',
      Math.max(1, cam.scale * 0.6)
    );
  volume(c, cam, chamfer(66, -30, 13, 13, 1.5), 3, 10, '#696573', '#474252', deep);
  for (let i = 0; i < 4; i++)
    disc(c, cam, 69 + (i % 2) * 4, -26 + Math.floor(i / 2) * 4, 13.2, 1.3, deep, null);
}

function cooler(c, cam, state) {
  const lift = state.lift,
    base = 10 + lift * 30,
    z = base + 9,
    top = z + 8 + lift * 24;
  const finOutline = chamfer(-75, -26, 152, 52, 9);
  volume(c, cam, finOutline, base, 8, '#a29a91', '#7b6f75', '#6a606f');
  for (let x = -67; x < 73; x += 3.5) {
    const y0 = -24 + (Math.abs(x) > 61 ? 5 : 0),
      y1 = 24 - (Math.abs(x) > 61 ? 5 : 0);
    lead(
      c,
      cam,
      [
        [x, y0],
        [x, y1]
      ],
      z,
      '#494c5a',
      Math.max(1, cam.scale * 0.62)
    );
    lead(
      c,
      cam,
      [
        [x + 1, y0],
        [x + 1, y1]
      ],
      z,
      '#c4beb0',
      Math.max(1, cam.scale * 0.46)
    );
    line(c, [cam.at(x, y1, base + 1), cam.at(x, y1, z)], '#4e4a57', Math.max(1, cam.scale * 0.5));
  }
  for (let i = 0; i < 3; i++) {
    const path = [
      [-73, -14 + i * 5],
      [-77, -8 + i * 4],
      [-76, 15 + i * 3],
      [-69, 23 + i * 2],
      [20, 23 + i * 2],
      [29, 16 + i * 2],
      [50, 15 + i * 2],
      [63, 9 + i * 2]
    ];
    lead(c, cam, path, z + 1.1, deep, Math.max(2, cam.scale * 4));
    lead(c, cam, path, z + 1.45, copper, Math.max(1, cam.scale * 2.6));
    lead(c, cam, path, z + 2.0, gold, Math.max(1, cam.scale * 0.8));
  }
  const shroud = [
    [-83, -14],
    [-72, -31],
    [-51, -31],
    [-46, -28],
    [13, -28],
    [23, -32],
    [70, -32],
    [83, -19],
    [83, 19],
    [71, 31],
    [29, 31],
    [23, 27],
    [-38, 27],
    [-46, 31],
    [-70, 31],
    [-83, 17]
  ];
  volume(c, cam, shroud, top - 6.5, 6.5, '#a46951', '#835044', '#59404f');
  face(
    c,
    cam,
    [
      [-80, -13],
      [-67, -27],
      [-52, -27],
      [-70, -10],
      [-71, 9],
      [-61, 22],
      [-70, 20],
      [-80, 12]
    ],
    top + 0.2,
    '#db9a61',
    '#61404b'
  );
  face(
    c,
    cam,
    [
      [-7, -27],
      [13, -27],
      [23, -30],
      [38, -30],
      [26, -20],
      [13, -15],
      [4, -5],
      [-3, -6],
      [-6, -17]
    ],
    top + 0.3,
    '#6c5e78',
    ink
  );
  face(
    c,
    cam,
    [
      [-10, 26],
      [11, 26],
      [15, 18],
      [9, 12],
      [3, 11],
      [-4, 17]
    ],
    top + 0.3,
    '#786579',
    ink
  );
  face(
    c,
    cam,
    [
      [68, -23],
      [78, -15],
      [78, 14],
      [65, 26],
      [57, 24],
      [71, 13],
      [72, -8],
      [59, -23]
    ],
    top + 0.3,
    '#e5a569',
    ink
  );
  lead(
    c,
    cam,
    [
      [-67, -27],
      [-51, -27],
      [-47, -25],
      [-22, -25]
    ],
    top + 0.7,
    cream,
    Math.max(1, cam.scale)
  );
  for (let i = 0; i < 6; i++)
    lead(
      c,
      cam,
      [
        [-8 + i * 2.2, -21 + i * 0.2],
        [-5 + i * 2.2, -16 + i * 0.2]
      ],
      top + 0.4,
      steel,
      Math.max(1, cam.scale * 0.7)
    );
  for (let i = 0; i < 3; i++)
    lead(
      c,
      cam,
      [
        [9 + i * 5, 21],
        [15 + i * 5, 16]
      ],
      top + 0.5,
      gold,
      Math.max(1, cam.scale * 1.2)
    );
  fan(c, cam, -41, 0, top + 1, state.angle, 23);
  fan(c, cam, 40, 0, top + 1, state.angle + 1.2, 23);
  for (const x of [-73, 72]) for (const y of [-17, 17]) nut(c, cam, x, y, top + 0.6, 2.1);
  for (const sign of [-1, 1]) {
    const x = sign * 77 + sign * state.open * 10;
    volume(c, cam, chamfer(x - 3, -6, 6, 13, 1), top - 3, 3, '#bec3b6', '#756d73', '#5a5568');
    lead(
      c,
      cam,
      [
        [x - 1, -3],
        [x - 1, 4]
      ],
      top + 0.4,
      state.hit ? cream : steel,
      1.6
    );
  }
}
function socket(c, cam) {
  // A black open test-bench cradle and its PCIe slot support the working card.
  const base = [
    [-106, -49],
    [83, -49],
    [105, -26],
    [105, 46],
    [-95, 46],
    [-106, 36]
  ];
  volume(c, cam, base, -12, 7, '#414355', '#393242', '#292536');
  for (let i = 0; i < 5; i++) {
    const x = -81 + i * 32;
    lead(
      c,
      cam,
      [
        [x, 44],
        [x + 18, 44]
      ],
      -4.5,
      '#696e79',
      Math.max(1, cam.scale)
    );
    nut(c, cam, x, -40, -4.6, 2.7);
  }
  volume(c, cam, chamfer(-46, 30, 95, 12, 3), -5, 6, '#746872', '#514453', ink);
  lead(
    c,
    cam,
    [
      [-39, 35],
      [42, 35]
    ],
    1.2,
    '#2d2637',
    Math.max(2, cam.scale * 2)
  );
  // Power plug and insulated wires enter from the rear edge, distinct from the signal leaving the port.
  for (let i = 0; i < 4; i++) {
    const cable = [
      [76 + i, -23],
      [93 + i, -41],
      [106 + i, -52],
      [128 + i, -54],
      [147 + i, -63]
    ];
    lead(c, cam, cable, 1, i % 2 ? '#8d6158' : '#473949', Math.max(1, cam.scale * 2.4));
  }
}
function lensTimeline(d, cues) {
  const f = (name, fallback) => cues.find((e) => e.event === name)?.at ?? fallback * d;
  const normalized = (t) => clamp(t / d);
  const latch = normalized(f('cooler-unlatch', 0.155)),
    lift = normalized(f('cooler-lift', 0.205));
  const returnWork = 0.665,
    display = Math.max(0.8, Math.min(0.94, normalized(f('pixel-reveal', 0.915))));
  return { latch, lift, returnWork, display };
}
function frameState(time, plan, sheet, landmarks) {
  const d = sheet.duration,
    u = clamp(time / d),
    frame = Math.round(time * VIDEO_FPS),
    cs = sheet.cues;
  const inTime = (start, end) => ease((u - start) / Math.max(0.004, end - start));
  const find = (event) => cs.filter((q) => q.event === event),
    latest = (events) => cs.filter((q) => events.includes(q.event) && q.frame <= frame).at(-1);
  const hook = latest(['hook', 'resolve']),
    hit = latest(['cooler-unlatch']),
    clampHit = hit && frame - hit.frame < 5;
  const s = landmarks;
  const rise = inTime(s.lift, s.lift + 0.073),
    returns = inTime(s.returnWork - 0.065, s.returnWork + 0.014);
  const macroStart = Math.min(0.295, s.lift + 0.065),
    departure = 0.63;
  const follow = clamp((u - macroStart) / (departure - macroStart));
  const pulse = latest(['packet-launch', 'compute', 'lane-ignite', 'output-write']);
  const subsequent = cs.find(
    (q) =>
      q.frame > (pulse?.frame ?? Infinity) &&
      ['packet-launch', 'compute', 'lane-ignite', 'output-write'].includes(q.event)
  );
  const position = pulse
    ? clamp((frame - pulse.frame + 1) / clamp((subsequent?.frame ?? pulse.frame + 16) - pulse.frame, 5, 20))
    : 0;
  const signal = follow < 1 ? (follow > 0 ? mix(0.03, 0.53, follow) : 0) : position;
  const firing = (follow > 0.52 && follow < 0.96) || (u > 0.67 && u < 0.895);
  const displayHit = find('pixel-reveal')[0]?.frame ?? Math.round(d * 0.91 * VIDEO_FPS);
  const started = frame >= displayHit;
  const reveal = started ? clamp((frame - displayHit + 1) / 6) : 0;
  const writes = find('output-write').filter((q) => q.frame <= frame).length;
  const displayApproach = inTime(Math.min(0.86, s.display - 0.1), Math.min(0.94, s.display + 0.011));
  let camera = interp(
    [
      [0, 2, 0, 8, 1.13, -0.31, 0.96, 263],
      [0.035, 0, -2, 11, 1.23, -0.34, 1.03, 261],
      [0.11, -13, 0, 17, 1.42, -0.57, 0.78, 269],
      [0.145, -7, 0, 10, 1.32, -0.47, 0.61, 269],
      [s.lift, 0, 0, 18, 1.22, -0.32, 0.55, 253],
      [macroStart, -13, 0, 19, 1.65, -0.17, 0.57, 251],
      [macroStart + 0.045, -47, -1, 6, 2.62, -0.2, 1.04, 228],
      [0.392, -35, 2, 6, 3.35, -0.44, 1.05, 234],
      [0.475, -14, -2, 6, 4.45, -0.35, 0.92, 226],
      [0.552, 5, -2, 7, 5.08, -0.21, 0.91, 230],
      [0.61, 16, 3, 7, 4.26, 0.03, 0.8, 231],
      [0.669, 5, 0, 11, 1.56, -0.35, 0.62, 260],
      [0.75, 11, -1, 12, 1.72, -0.39, 0.8, 256],
      [0.82, -8, 4, 11, 1.55, -0.56, 0.67, 256],
      [0.88, -28, 1, 13, 1.24, -0.42, 0.82, 280],
      [0.94, 1, 4, 12, 0.94, -0.31, 0.94, 298],
      [1, 4, 5, 13, 1.02, -0.31, 0.96, 299]
    ].sort((a, b) => a[0] - b[0]),
    u
  );
  const lens = inTime(0.285, 0.34) * (1 - inTime(0.615, 0.658));
  if (lens) {
    const at = onPath(route, signal);
    camera[0] = mix(camera[0], at[0], lens * 0.63);
    camera[1] = mix(camera[1], at[1], lens * 0.65);
    camera[3] += lens * 0.58;
  }
  if (u >= 0.058 && u < 0.125)
    camera = interp(
      [
        [0.058, -41, 0, 21, 1.85, -0.23, 1.12, 239],
        [0.096, -41, 1, 22, 2.36, -0.46, 1.04, 234],
        [0.125, -22, 0, 22, 1.88, -0.6, 0.8, 247]
      ],
      u
    );
  if (u >= 0.688 && u < 0.743)
    camera = interp(
      [
        [0.688, -83, -3, 7, 2.3, -0.55, 0.75, 242],
        [0.743, -98, -6, 7, 3.37, -0.37, 0.61, 239]
      ],
      u
    );
  if (u >= 0.743 && u < 0.835) camera = [3, 0, 9, 0.95, -0.31, 0.94, 284];
  const phase =
    u < 0.026
      ? 'screen-open'
      : u < 0.058
        ? 'bench'
        : u < 0.125
          ? 'fan'
          : u < macroStart
            ? 'open'
            : u < 0.425
              ? 'memory'
              : u < 0.54
                ? 'die'
                : u < 0.645
                  ? 'alu'
                  : u < 0.688
                    ? 'together'
                    : u < 0.743
                      ? 'port'
                      : u < 0.835
                        ? 'wire'
                        : u < s.display
                          ? 'pixels'
                          : u < 0.974
                            ? 'monitor'
                            : 'screen-loop';

  return {
    u,
    phase,
    camera,
    frame,
    lens,
    section: inTime(0.46, 0.515) * (1 - inTime(0.59, 0.64)),
    angle: time * (hook ? 6.3 : 1.1),
    open: inTime(s.latch, s.latch + 0.024) * (1 - returns),
    lift: rise * (1 - returns),
    hit: clampHit,
    hideCooler: inTime(macroStart - 0.005, macroStart + 0.04) * (1 - inTime(0.61, 0.68)),
    transparent: inTime(0.64, 0.68) * (1 - inTime(0.82, 0.88)),
    signal,
    charge: position,
    compute: firing ? 0.55 + 0.45 * (1 - position) : 0,
    writes,
    reveal,
    displayApproach,
    started,
    hook: hook && frame - hook.frame < 6,
    recentWrite: latest(['output-write'])?.frame ?? -1000
  };
}

const copy = {
  'screen-open': ['How does a GPU draw this?', 'Start with one moving frame', 'FRAME', 'IN MOTION'],
  'screen-loop': ['The next frame', 'The cable car keeps moving', 'FRAME', 'IN MOTION'],
  fan: ['Cooling the chip', 'Two fans push air through the fins', 'FANS', 'TURN'],
  port: ['The frame leaves the card', 'The connector carries display data', 'PORT', 'ACTIVE'],
  wire: ['Along the display cable', 'The signal travels to the monitor', 'LINK', 'TRANSFER'],
  pixels: ['The display writes color', 'Rows of tiny pixels rebuild the frame', 'DISPLAY', 'SCAN'],
  bench: ['How does a GPU draw this?', 'Inside the graphics card', 'CARD', 'READY'],
  open: ['Under the cooler', 'Copper carries the heat away', 'COOLER', 'LIFT'],
  memory: ['Memory sends the data', 'Follow one bright signal', 'VRAM', 'READ'],
  die: ['Into the silicon', 'Tiny traces lead into the die', 'CHIP', 'IN'],
  alu: ['The shader runs', 'The same instruction reaches many lanes', 'SHADER', 'RUN'],
  together: ['Many pixels at once', 'Independent values share the operation', 'LANES', 'ACTIVE'],
  output: ['From chip to screen', 'Color values reach the output', 'VIDEO', 'OUT'],
  monitor: ['Now the frame moves', 'The next frame moves the cable car', 'FRAME', 'ON SCREEN']
};
function plaques(c, state, scene, title) {
  const [head, sub, left, right] = copy[state.phase];
  // Render at the export size: the small world remains crisp, the two editorial plaques stay readable on a phone.
  c.save();
  c.scale(3, 3);
  const font = 'Barlow, Arial, sans-serif';
  c.textBaseline = 'middle';
  poly(c, chamfer(8, 12, 47, 11, 1.5), '#efaa5d', '#271b2b', 1.2);
  label(c, 'GPU / ' + left, 31.5, 17.8, 6.6, ink, 'center');
  poly(c, chamfer(169, 12, 63, 11, 1.5), '#e4d29c', ink, 1.2);
  label(c, right, 201, 17.8, 6.7, ink, 'center');
  box(c, 59, 15, 105, 4, '#38283d');
  box(c, 60, 16, Math.max(2, 103 * state.u), 2, copper);
  const words = String(title || head).split(/\s+/u);
  let rows,
    size = 14;
  for (; size >= 9; size--) {
    c.font = 'bold ' + size + 'px ' + font;
    rows = [];
    let row = '';
    for (const word of words) {
      if (row && c.measureText(row + ' ' + word).width > 196) {
        rows.push(row);
        row = '';
      }
      row += (row ? ' ' : '') + word;
    }
    if (row) rows.push(row);
    if (rows.length <= 2 || size === 9) break;
  }
  const widest = Math.max(91, ...rows.map((s) => c.measureText(s).width));
  const w = Math.min(218, widest + 17),
    lineHeight = size + 1,
    h = 8 + rows.length * lineHeight,
    x = (W - w) / 2,
    y = 33;
  poly(c, chamfer(x + 1.5, y + 2, w, h, 2.5), deep, ink, 1);
  poly(c, chamfer(x, y, w, h, 2.5), '#f8e2ad', ink, 1.5);
  line(
    c,
    [
      [x + 4, y + 2],
      [x + w - 4, y + 2]
    ],
    '#fff2d3',
    1
  );
  box(c, x + 4, y + 4, 2, h - 8, '#cc8b58');
  for (const [i, s] of rows.entries())
    label(c, s, W / 2, y + 4 + lineHeight * 0.5 + lineHeight * i, size, '#312431', 'center');
  c.font = 'bold 7.2px ' + font;
  const sW = Math.min(216, c.measureText(sub).width + 12);
  poly(c, chamfer((W - sW) / 2, y + h + 3, sW, 13, 1), '#b96a43', ink, 1);
  label(c, sub, W / 2, y + h + 9.8, 7.2, '#ffebbb', 'center');
  c.restore();
}
function callout(c, camera, point, word, lean) {
  const [x, y] = camera.at(...point);
  if (x < 6 || x > W - 6 || y < 89 || y > H - 23) return;
  const tx = clamp(x + lean * 40, 35, 203),
    ty = clamp(y + (lean > 0 ? 24 : -22), 115, 365),
    w = word.length * 4.0 + 9;
  const bx = clamp(tx - (lean < 0 ? w : 0), 5, W - w - 5),
    turn = lean < 0 ? bx + w : bx;
  line(
    c,
    [
      [x, y],
      [x + lean * 7, y],
      [turn, ty]
    ],
    ink,
    3
  );
  line(
    c,
    [
      [x, y],
      [x + lean * 7, y],
      [turn, ty]
    ],
    gold,
    1
  );
  box(c, x - 1, y - 1, 3, 3, cream);
  poly(c, chamfer(bx, ty - 5.5, w, 11, 1.3), '#3b2b40', ink);
  label(c, word, bx + w / 2, ty + 0.4, 6.7, '#fff0be', 'center');
}
function screenDetail(c, movie, state, movieTime) {
  c.imageSmoothingEnabled = false;
  const raster = state.phase === 'pixels';
  const left = -10,
    top = 87,
    width = 263,
    height = 208;
  poly(c, chamfer(left - 2, top - 4, width + 4, height + 9, 7), '#807586', ink, 3);
  poly(c, chamfer(left, top, width, height, 5), '#282635', ink, 2);
  const x = 3,
    y = top + 12,
    w = 234,
    h = 177;
  const car = 12 + ((movieTime * 11) % 70);
  if (!raster) {
    // Optical close-up on the same moving cable car that the finished monitor displays.
    const sourceWidth = 37,
      sourceX = clamp(car - 15, 0, 104 - sourceWidth);
    c.drawImage(movie, Math.round(sourceX), 18, sourceWidth, 39, x, y, w, h);
  } else {
    // A crop of this actual frame sampled at display-pixel scale, with three separate color apertures.
    const raw = movie.getContext('2d').getImageData(0, 0, 104, 59).data;
    const nx = 31,
      ny = 23,
      stepX = w / nx,
      stepY = h / ny;
    const startX = Math.round(clamp(car - 12, 0, 104 - nx)),
      startY = 27;
    const advance = clamp(0.02 + (state.writes / 4) * 0.85 + clamp((state.u - 0.835) / 0.12) * 0.13);
    for (let row = 0; row < ny; row++)
      for (let col = 0; col < nx; col++) {
        const p = ((startY + row) * 104 + startX + col) * 4;
        const threshold = (row * nx + col) / (nx * ny);
        const light = threshold < advance ? 1 : 0.44;
        const [red, green, blue] = [raw[p], raw[p + 1], raw[p + 2]].map((v) => Math.round(v * light));
        const xx = x + col * stepX,
          yy = y + row * stepY;
        box(c, xx, yy, stepX - 0.4, stepY - 0.8, 'rgb(' + [red, green, blue].join(',') + ')');
        box(
          c,
          xx,
          yy,
          1,
          stepY - 1,
          'rgb(' + [red, Math.round(green * 0.42), Math.round(blue * 0.5)].join(',') + ')'
        );
        box(
          c,
          xx + stepX - 2,
          yy,
          1,
          stepY - 1,
          'rgb(' + [Math.round(red * 0.5), Math.round(green * 0.59), blue].join(',') + ')'
        );
      }
    const yy = y + Math.min(ny - 1, Math.floor(advance * ny)) * stepY;
    line(
      c,
      [
        [x, yy],
        [x + w, yy]
      ],
      cream,
      1.3
    );
  }
  poly(
    c,
    [
      [99, top + height + 4],
      [144, top + height + 4],
      [148, top + height + 15],
      [166, top + height + 22],
      [80, top + height + 22],
      [98, top + height + 14]
    ],
    '#494554',
    ink,
    2
  );
  line(
    c,
    [
      [8, top + height - 3],
      [228, top + height - 3]
    ],
    '#7d6976',
    1
  );
  box(c, 221, top + height - 10, 5, 2, ice);
}

function stageWorld(c, bg, movie, state, time) {
  const cam = projector(state.camera),
    macro = clamp((cam.scale - 1.35) / 2.3);
  const drift = (state.camera[0] + 12) * 0.13,
    roomZoom = 1.02 + 0.19 * macro;
  c.save();
  c.imageSmoothingEnabled = false;
  c.drawImage(
    bg,
    Math.round((W * (1 - roomZoom)) / 2 - drift),
    Math.round(-4 - 6 * macro),
    W * roomZoom + 8,
    H * roomZoom + 10
  );
  if (macro > 0) {
    c.fillStyle = 'rgba(36,21,48,' + 0.33 * macro + ')';
    c.fillRect(0, 0, W, H);
  }
  const show = state.displayApproach,
    monX = mix(87, 14, show),
    monY = mix(121, 94, show),
    monW = mix(89, 211, show);
  monitor(c, movie, monX, monY, monW, state.reveal, time, state.hook);
  const port = cam.at(-115, -7, 8),
    x0 = Math.max(-12, port[0] - 13),
    y0 = Math.min(351, port[1] + 19),
    end = [monX + 5, monY + monW * 0.53];
  const cable = [
    port,
    [x0, y0],
    [x0 - 9, y0 + 6],
    [x0 - 20, y0 + 4],
    [x0 - 24, y0 - 2],
    [x0 - 17, y0 - 16],
    [end[0] - 12, end[1] + 4],
    end
  ];
  line(c, cable, ink, 4);
  line(c, cable, '#886850', 1);
  if (
    ['output', 'wire', 'port'].includes(state.phase) &&
    (state.phase === 'wire' || state.frame - state.recentWrite < 11)
  ) {
    const pos = onPath(
      cable,
      state.phase === 'wire'
        ? clamp((state.u - 0.743) / (0.835 - 0.743))
        : clamp((state.frame - state.recentWrite + 1) / 9)
    );
    box(c, pos[0] - 2, pos[1] - 1, 5, 3, ice);
  }
  // The heavy test bench sits on the mat. Layered pixel shadows anchor its near edge.
  if (macro < 0.95) {
    for (const [dx, dy, a] of [
      [3, 5, 0.17],
      [2, 3, 0.23],
      [0, 1, 0.27]
    ]) {
      const v = chamfer(-108, -49, 215, 101, 15).map(([x, y]) => {
        const q = cam.at(x, y, -13);
        return [q[0] + dx, q[1] + dy];
      });
      poly(c, v, 'rgba(31,18,38,' + a + ')', null);
    }
  }
  socket(c, cam);
  circuit(c, cam, state);
  const opacity = 1 - state.hideCooler;
  if (opacity > 0.015) {
    c.save();
    c.globalAlpha = opacity;
    if (state.transparent > 0.015) {
      const cutX = mix(104, -25, state.transparent),
        z = 17;
      const edge = [cam.at(cutX, -200, z), cam.at(cutX, 200, z), cam.at(-380, 200, z), cam.at(-380, -200, z)];
      c.beginPath();
      edge.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
      c.clip();
    }
    cooler(c, cam, state);
    c.restore();
    if (state.transparent > 0.7) {
      const cutX = mix(104, -25, state.transparent);
      lead(
        c,
        cam,
        [
          [cutX, -26],
          [cutX, 26]
        ],
        17,
        '#e8a664',
        Math.max(1, cam.scale * 0.9)
      );
    }
  }
  if (state.phase === 'open' && state.lift > 0.37) callout(c, cam, [4, 6, 8], 'DIE', 1);
  else if (state.phase === 'memory') callout(c, cam, [-54, 6, 6], 'VRAM', 1);
  else if (state.phase === 'die') callout(c, cam, [-9, 3, 8], 'SILICON', -1);
  else if (state.phase === 'port') callout(c, cam, [-106, -6, 11], 'DISPLAY OUT', 1);
  else if (state.phase === 'alu') callout(c, cam, [7, -3, 8], 'SHADER', 1);
  if (state.phase === 'output' && state.writes) {
    const glow = 1 - clamp((state.frame - state.recentWrite) / 6);
    if (glow > 0) {
      box(c, port[0] - 2, port[1] - 2, 5, 4, '#ffe9a8');
    }
  }
  c.restore();
  return cable;
}
export async function createGpuCutaway(plan) {
  const sheet = createCueSheet(plan),
    landmarks = lensTimeline(sheet.duration, sheet.cues);
  let bg;
  try {
    bg = await loadImage(fileURLToPath(new URL('./assets/gpu-workbench.png', import.meta.url)));
  } catch {
    bg = workbench();
  }
  const frame = createCanvas(W, H),
    c = frame.getContext('2d'),
    movie = createCanvas(104, 59),
    m = movie.getContext('2d');
  return (out, scene, index, p, local, time, editedTitle) => {
    const state = frameState(time, plan, sheet, landmarks);
    const movieTime =
      state.phase === 'screen-loop'
        ? time - sheet.duration
        : state.phase === 'screen-open' || state.started
          ? time
          : 0;
    screenMovie(m, movieTime);
    c.clearRect(0, 0, W, H);
    const cable = stageWorld(c, bg, movie, state, time);
    if (['screen-open', 'screen-loop', 'pixels'].includes(state.phase))
      screenDetail(c, movie, state, movieTime);
    out.save();
    out.imageSmoothingEnabled = false;
    if (state.phase === 'wire') {
      const travel = clamp((state.u - 0.743) / (0.835 - 0.743)),
        center = onPath(cable, travel),
        zoom = 2.07;
      const sw = W / zoom,
        sh = H / zoom;
      out.drawImage(
        frame,
        Math.round(clamp(center[0] - sw / 2, 0, W - sw)),
        Math.round(clamp(center[1] - sh * 0.53, 0, H - sh)),
        sw,
        sh,
        0,
        0,
        720,
        1280
      );
    } else out.drawImage(frame, 0, 0, 720, 1280);
    const title =
      state.phase === 'screen-open' || index === 0
        ? (editedTitle ?? (state.phase === 'screen-open' ? plan.title : undefined))
        : undefined;
    plaques(out, state, scene, title);
    out.restore();
  };
}
