import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { coolingTimeline, coolingShotAt } from './gpu-cooling-timeline.mjs';

GlobalFonts.registerFromPath(fileURLToPath(new URL('./fonts/Bevan-Regular.ttf', import.meta.url)), 'Bevan');
const W = 360,
  H = 640,
  TAU = Math.PI * 2;
const ink = '#090d20',
  cream = '#fff1ca',
  cyan = '#8ae8fb';
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (x) => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
function path(c, pts, close = true) {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  if (close) c.closePath();
}
function face(c, pts, fill, edge = null, weight = 1) {
  path(c, pts);
  c.fillStyle = fill;
  c.fill();
  if (edge) {
    c.strokeStyle = edge;
    c.lineWidth = weight;
    c.stroke();
  }
}
function line(c, pts, color, w = 1) {
  path(c, pts, false);
  c.strokeStyle = color;
  c.lineWidth = w;
  c.stroke();
}
function rect(c, x, y, w, h, color) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
function ellipse(c, x, y, rx, ry, fill, stroke, w = 1) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = w;
    c.stroke();
  }
}
function clipped(x, y, w, h, r = 6) {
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
function gradient(c, x1, y1, x2, y2, stops) {
  const g = c.createLinearGradient(x1, y1, x2, y2);
  for (const [at, col] of stops) g.addColorStop(at, col);
  return g;
}
function text(c, word, x, y, px, color, align = 'left', family = 'Barlow, Arial, sans-serif') {
  c.font = 'bold ' + px + 'px ' + family;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillStyle = color;
  c.fillText(word, x, y);
}
function star(c, x, y, size, col) {
  face(
    c,
    [
      [x, y - size],
      [x + size * 0.23, y - size * 0.22],
      [x + size, y],
      [x + size * 0.23, y + size * 0.22],
      [x, y + size],
      [x - size * 0.23, y + size * 0.22],
      [x - size, y],
      [x - size * 0.23, y - size * 0.22]
    ],
    col
  );
}
// The board, shroud and fins share an orthographic camera. Hardware can lift or pivot
// without detaching the contact point, and every leader follows its component.
function camera({ x = 180, y = 348, zoom = 1.65, yaw = -0.28, pitch = 0.87, target = [0, 0, 0] }) {
  const cs = Math.cos(yaw),
    sn = Math.sin(yaw),
    up = Math.sin(pitch),
    z = Math.cos(pitch);
  return ([X, Y, Z = 0]) => {
    X -= target[0];
    Y -= target[1];
    Z -= target[2];
    return [x + zoom * (X * cs + Y * sn), y + zoom * ((X * sn - Y * cs) * up - Z * z)];
  };
}
function surface(c, P, coords, z, color, edge = ink, w = 0.85) {
  face(
    c,
    coords.map(([x, y]) => P([x, y, z])),
    color,
    edge,
    w
  );
}
function prism(c, P, shape, z, h, top, near, side) {
  const low = shape.map(([x, y]) => P([x, y, z])),
    high = shape.map(([x, y]) => P([x, y, z + h]));
  const faces = shape.map((p, i) => {
    const j = (i + 1) % shape.length;
    return {
      points: [low[i], low[j], high[j], high[i]],
      middle: (low[i][1] + low[j][1]) / 2,
      shade: Math.abs(p[0] - shape[j][0]) > Math.abs(p[1] - shape[j][1]) ? near : side
    };
  });
  for (const f of faces.sort((a, b) => a.middle - b.middle)) face(c, f.points, f.shade, ink, 0.85);
  face(c, high, top, ink, 1);
}
function worldLine(c, P, points, col, w = 1) {
  line(c, points.map(P), col, w);
}
function onPlane(c, P, x, y, z, draw) {
  const a = P([x, y, z]),
    b = P([x + 1, y, z]),
    d = P([x, y + 1, z]);
  c.save();
  c.transform(b[0] - a[0], b[1] - a[1], d[0] - a[0], d[1] - a[1], a[0], a[1]);
  draw();
  c.restore();
}
function board(c, P, heat, time) {
  prism(c, P, clipped(-98, -42, 196, 84, 6), -5, 5, '#284656', '#162633', '#84938a');
  const teeth = [
    [-49, -43],
    [17, -43],
    [17, -50],
    [10, -50],
    [10, -47],
    [8, -47],
    [8, -50],
    [-49, -50]
  ];
  surface(c, P, teeth, -2, '#dca24c');
  for (let x = -47; x < 17; x += 2.8)
    worldLine(
      c,
      P,
      [
        [x, -43, -1],
        [x, -50, -1]
      ],
      '#765431',
      0.8
    );
  for (let i = 0; i < 18; i++) {
    const x = -86 + i * 10,
      y = i % 2 ? 32 : -28,
      dir = i % 2 ? -1 : 1;
    worldLine(
      c,
      P,
      [
        [x, y, 1],
        [x, y + dir * 4, 1],
        [x + dir * 6, y + dir * 10, 1],
        [x + dir * (11 + (i % 5)), y + dir * 10, 1]
      ],
      i % 3 ? '#638b87' : '#ca935d',
      0.8
    );
  }
  for (let i = 0; i < 9; i++) {
    const x = -79 + i * 19;
    prism(c, P, clipped(x, 22, 11, 9, 1), 0.5, 3, '#596476', '#27263b', '#343345');
    for (let j = 0; j < 4; j++)
      worldLine(
        c,
        P,
        [
          [x + 1 + j * 2.5, 21, 1],
          [x + 1 + j * 2.5, 19, 1]
        ],
        '#e6ca9c',
        1.3
      );
    prism(c, P, clipped(x, -34, 8, 5, 1), 0, 2, '#b8a97f', '#756550', '#daccac');
  }
  const socket = clipped(-42, -20, 49, 40, 4);
  prism(c, P, socket, 1, 3, '#63846b', '#394344', '#6e776b');
  for (let i = 0; i < 9; i++) {
    worldLine(
      c,
      P,
      [
        [-39 + i * 5, -21, 3],
        [-39 + i * 5, -24, 3]
      ],
      '#dfbe7d',
      1
    );
    worldLine(
      c,
      P,
      [
        [-39 + i * 5, 21, 3],
        [-39 + i * 5, 23, 3]
      ],
      '#dfbe7d',
      1
    );
  }
  const hot = heat > 0.45;
  prism(c, P, clipped(-32, -12, 28, 24, 2), 4, 3, hot ? '#fa6d30' : '#718fa0', '#913c27', '#e5a565');
  onPlane(c, P, -18, 0, 7.15, () => {
    rect(c, -12, -9, 24, 18, hot ? '#a63026' : '#37485c');
    const thermal = gradient(
      c,
      -12,
      7,
      14,
      -9,
      hot
        ? [
            [0, '#ef5830'],
            [0.4, '#ffb334'],
            [0.7, '#f26429'],
            [1, '#ffeb86']
          ]
        : [
            [0, '#668f9b'],
            [0.6, '#809dad'],
            [1, '#b7c8ca']
          ]
    );
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 4; j++) rect(c, -11 + i * 3.8, -7.7 + j * 4, 3.1, 3.1, thermal);
  });
  if (hot) {
    const p = P([-18, 0, 8]);
    star(c, p[0] + 8, p[1] - 4, 2.5 + 2 * Math.sin(time * 6) ** 2, '#ffdf85');
  }
  for (const [x, y] of [
    [-91, -31],
    [87, 33],
    [85, -31],
    [-90, 33]
  ]) {
    onPlane(c, P, x, y, 1, () => {
      ellipse(c, 0, 0, 3.2, 3.2, '#bcab81', ink, 0.7);
      ellipse(c, 0, 0, 1.55, 1.55, ink);
    });
  }
  prism(c, P, clipped(-102, -42, 5, 84, 2), -8, 18, '#bbb3aa', '#505a71', '#9391a1');
}
function heatPipes(c, P, lift) {
  for (let i = 0; i < 3; i++) {
    const y = -15 + i * 15,
      z = 11 + lift,
      pts = [
        [-45, y, z],
        [-20, y, z + 2],
        [10, y, z + 2],
        [26, y + 5, z + 7],
        [64, y + 5, z + 7],
        [79, y - 1, z + 9]
      ];
    worldLine(c, P, pts, '#6f3627', 6);
    worldLine(c, P, pts, '#cb7439', 4.2);
    worldLine(
      c,
      P,
      pts.map(([x, Y, Z]) => [x, Y, Z + 1]),
      '#ffc885',
      1.3
    );
  }
}
function fins(c, P, lift, full = true) {
  const z = 14 + lift;
  for (const [start, last] of full
    ? [
        [-85, -26],
        [-18, 81]
      ]
    : [[-18, 81]]) {
    for (let x = last; x > start; x -= 3.2) {
      const notch = x < 0 ? 12 : 3,
        outline = [
          P([x, -33, z]),
          P([x, 33, z]),
          P([x, 33, z + 10]),
          P([x, 29, z + 14]),
          P([x, notch, z + 14]),
          P([x, notch - 3, z + 12]),
          P([x, -30, z + 12]),
          P([x, -33, z + 9])
        ];
      face(c, outline, x % 3 > 1 ? '#666f84' : '#737d90', ink, 0.52);
      worldLine(
        c,
        P,
        [
          [x, -31, z + 10],
          [x, -29, z + 12],
          [x, 27, z + 13],
          [x, 31, z + 10]
        ],
        '#e1dcc9',
        0.8
      );
    }
  }
  heatPipes(c, P, lift);
}
function rotor(c, P, cx, cy, z, ang, spin, shell = true) {
  onPlane(c, P, cx, cy, z, () => {
    if (shell) {
      ellipse(c, 0, 0, 32.3, 32.3, '#4d3b3e', ink, 1.4);
      ellipse(c, 0, 0, 29.9, 29.9, '#171b32', '#ffdb68', 1.25);
    } else ellipse(c, 0, 0, 30, 30, '#151c32', '#8995a4', 1);
    for (let i = 0; i < 7; i++) {
      c.save();
      c.rotate((i * TAU) / 7 + ang);
      c.beginPath();
      c.moveTo(4.5, -1.5);
      c.bezierCurveTo(8, -10, 20, -17, 26, -14);
      c.bezierCurveTo(28, -11, 29, -5, 28, -1.6);
      c.bezierCurveTo(20, -5, 14, -3, 7, 4);
      c.closePath();
      c.fillStyle = gradient(c, 9, 0, 24, -13, [
        [0, '#283244'],
        [0.42, '#69768b'],
        [0.86, '#adadad'],
        [1, '#e8dcc2']
      ]);
      c.fill();
      c.strokeStyle = '#0b1124';
      c.lineWidth = 0.72;
      c.stroke();
      line(
        c,
        [
          [8, -2],
          [14, -7],
          [23, -10],
          [27, -9]
        ],
        '#a8b1b8',
        0.65
      );
      c.restore();
    }
    ellipse(c, 0, 0, 8.5, 8.5, '#1a2337', '#adb0ac', 1.1);
    ellipse(c, 0, 0, 6.2, 6.2, '#d99d3e', '#46362d', 0.8);
    c.save();
    c.rotate(ang);
    face(
      c,
      [
        [1, -5],
        [4, -1],
        [1, 3],
        [-3, 4],
        [-1, 0],
        [-4, -2]
      ],
      '#fff1b5'
    );
    c.restore();
    if (spin > 0.6)
      for (let j = 0; j < 2; j++) {
        c.beginPath();
        c.arc(0, 0, 26 + j * 1.5, ang + j * 2.8, ang + 0.58 + j * 2.8);
        c.strokeStyle = '#dad8bf';
        c.lineWidth = 0.7;
        c.stroke();
      }
  });
}
const shroud = [
  [-90, -34],
  [-78, -40],
  [-50, -40],
  [-42, -36],
  [-6, -36],
  [2, -40],
  [36, -40],
  [46, -36],
  [78, -36],
  [91, -27],
  [91, 24],
  [81, 36],
  [48, 39],
  [40, 35],
  [-26, 35],
  [-35, 39],
  [-74, 39],
  [-90, 28]
];
function cover(c, P, lift, time, spin) {
  const z = 27 + lift;
  prism(c, P, shroud, z, 7, '#e4a025', '#ae571d', '#794020');
  const deck = z + 7;
  surface(
    c,
    P,
    [
      [-88, -29],
      [-75, -37],
      [-51, -37],
      [-58, -30],
      [-78, -23],
      [-83, -7],
      [-90, -3]
    ],
    deck + 0.1,
    '#ffdc59'
  );
  surface(
    c,
    P,
    [
      [-80, 25],
      [-72, 32],
      [-48, 35],
      [-42, 31],
      [-60, 28],
      [-70, 22]
    ],
    deck + 0.1,
    '#fff185'
  );
  surface(
    c,
    P,
    [
      [2, -37],
      [33, -37],
      [40, -34],
      [27, -28],
      [8, -28],
      [-3, -21],
      [-14, -19]
    ],
    deck + 0.1,
    '#ffdf5b'
  );
  surface(
    c,
    P,
    [
      [6, 30],
      [35, 31],
      [43, 36],
      [76, 33],
      [83, 26],
      [72, 28],
      [47, 27],
      [33, 23]
    ],
    deck + 0.1,
    '#ffdf5b'
  );
  surface(
    c,
    P,
    [
      [-4, -30],
      [6, -34],
      [14, -33],
      [3, -17],
      [-2, -7],
      [-4, 13],
      [-15, 28],
      [-24, 29],
      [-10, 11],
      [-10, -10]
    ],
    deck + 0.15,
    '#373b49'
  );
  for (let x = -6; x < 6; x += 3)
    worldLine(
      c,
      P,
      [
        [x, 25, deck + 0.3],
        [x + 7, 17, deck + 0.3]
      ],
      '#976323',
      1.1
    );
  for (const x of [-46, 44]) rotor(c, P, x, 0, deck + 0.25, time * (2.8 + spin * 6), spin);
  for (const [x, y] of [
    [-81, -25],
    [-74, 26],
    [-4, -28],
    [14, 27],
    [83, -23],
    [81, 24]
  ]) {
    onPlane(c, P, x, y, deck + 0.3, () => {
      ellipse(c, 0, 0, 2.1, 2.1, '#38353b', '#ffe69a', 0.7);
      line(
        c,
        [
          [-0.8, 0],
          [0.8, 0]
        ],
        '#d9ceae',
        0.6
      );
    });
  }
  for (let i = 0; i < 12; i++)
    worldLine(
      c,
      P,
      [
        [21 + i * 4, -36, z + 1],
        [23 + i * 4, -36, z + 5]
      ],
      '#382e31',
      1.55
    );
}

// Build an arclength strip along a single bent copper heat pipe. Both phases
// occupy that same sealed volume, with liquid returning inside the porous lining.
const knots = [
  [-198, 54],
  [-83, 54],
  [-50, 51],
  [-30, 44],
  [-4, 23],
  [22, 5],
  [47, -3],
  [75, -4],
  [143, -4],
  [169, -9],
  [188, -21],
  [199, -40],
  [203, -88]
];
const pipe = [];
for (let i = 0; i < knots.length - 1; i++) {
  const a = knots[Math.max(0, i - 1)],
    b = knots[i],
    d = knots[i + 1],
    e = knots[Math.min(knots.length - 1, i + 2)];
  for (let j = 0; j < 9; j++) {
    const t = j / 9;
    const pt = [0, 1].map(
      (k) =>
        0.5 *
        (2 * b[k] +
          (-a[k] + d[k]) * t +
          (2 * a[k] - 5 * b[k] + 4 * d[k] - e[k]) * t * t +
          (-a[k] + 3 * b[k] - 3 * d[k] + e[k]) * t * t * t)
    );
    pipe.push(pt);
  }
}
pipe.push(knots.at(-1));
let dist = 0;
const lengths = pipe.map((v, i) =>
  i ? (dist += Math.hypot(v[0] - pipe[i - 1][0], v[1] - pipe[i - 1][1])) : 0
);
function pipeAt(u, normal = 0) {
  u = clamp(u) * dist;
  let i = 1;
  while (i < lengths.length - 1 && lengths[i] < u) i++;
  const a = pipe[i - 1],
    b = pipe[i],
    ds = lengths[i] - lengths[i - 1],
    f = (u - lengths[i - 1]) / ds;
  const tx = (b[0] - a[0]) / ds,
    ty = (b[1] - a[1]) / ds;
  return [mix(a[0], b[0], f) - normal * ty, mix(a[1], b[1], f) + normal * tx];
}
function strip(c, a, b, offset, w, col) {
  const pts = [];
  const n = Math.max(2, Math.ceil((b - a) * 85));
  for (let i = 0; i <= n; i++) pts.push(pipeAt(mix(a, b, i / n), offset));
  line(c, pts, col, w);
}
function vaporDrop(c, x, y, s, col) {
  c.beginPath();
  c.moveTo(x, y - s * 1.7);
  c.bezierCurveTo(x + s * 0.25, y - 0.3 * s, x + s * 1.15, y + 0.1 * s, x + s * 0.8, y + s * 0.78);
  c.bezierCurveTo(x + s * 0.35, y + s * 1.4, x - s * 0.7, y + s * 1.18, x - s * 0.85, y + s * 0.6);
  c.bezierCurveTo(x - s, y + 0.03 * s, x - s * 0.32, y - 0.6 * s, x, y - s * 1.7);
  c.fillStyle = col;
  c.fill();
  line(
    c,
    [
      [x - 0.45 * s, y + 0.6 * s],
      [x - 0.3 * s, y + 0.88 * s]
    ],
    '#efffff',
    1
  );
}
function macro(c, shot, p, time, hit) {
  const conf = {
    boil: [0.17, 0.23, 1.87, 1.99],
    travel: [0.27, 0.68, 1.55, 1.7],
    condense: [0.78, 0.856, 1.9, 1.94],
    wick: [0.77, 0.31, 2.42, 2.16]
  }[shot];
  const cam = mix(conf[0], conf[1], ease(p)),
    z = mix(conf[2], conf[3], p),
    focal = pipeAt(cam);
  const ox = 180 - z * focal[0],
    oy = 331 - z * focal[1];
  c.save();
  c.translate(ox, oy);
  c.scale(z, z);
  // Evaporator sits directly on the package. At the other end the pipe passes
  // through a continuous bank of aluminum fins.
  face(
    c,
    [
      [-202, 94],
      [-59, 94],
      [-47, 105],
      [-63, 114],
      [-193, 114],
      [-206, 104]
    ],
    '#426158',
    ink,
    1.7
  );
  rect(c, -186, 88, 116, 10, '#47323e');
  rect(c, -174, 81, 96, 9, '#fc6936');
  rect(c, -175, 78, 96, 5, '#ffdf78');
  for (let i = -169; i < -76; i += 9) {
    rect(c, i, 89, 4, 3, '#fff4a9');
    rect(c, i + 2, 106, 4, 3, '#a3a085');
  }
  face(
    c,
    [
      [-196, 70],
      [-71, 70],
      [-57, 59],
      [-52, 65],
      [-61, 78],
      [-184, 83],
      [-196, 78]
    ],
    '#d2763a',
    '#512e2c',
    1.6
  );
  line(
    c,
    [
      [-194, 71],
      [-73, 71],
      [-60, 61]
    ],
    '#ffe1a2',
    2.4
  );
  for (let i = 0; i < 21; i++) {
    const x = 119 + i * 4.5,
      y = -56 - (i % 3);
    face(
      c,
      [
        [x, y],
        [x + 5, y - 5],
        [x + 7, y - 4],
        [x + 7, 36],
        [x, 44]
      ],
      i % 3 ? '#626d83' : '#768194',
      '#1b263c',
      0.6
    );
    line(
      c,
      [
        [x, y],
        [x + 5, y - 5],
        [x + 7, y - 4]
      ],
      '#dadce0',
      1.15
    );
    line(
      c,
      [
        [x + 1, y + 1],
        [x + 1, 42]
      ],
      i % 4 ? '#929aaa' : '#d1c9b5',
      0.65
    );
  }
  // Round outer wall, machined highlight and an open longitudinal inspection section.
  for (const [w, color, off] of [
    [53, '#211727', 0],
    [49, '#863f2a', 0],
    [43, '#e98e47', -1],
    [34, '#ffd397', -1],
    [31, '#8c492e', 0],
    [27, '#172947', 0],
    [23, '#10243e', 0]
  ])
    strip(c, 0, 1, off, w, color);
  strip(c, 0.011, 0.99, -20, 2.6, '#ffe1a0');
  strip(c, 0.011, 0.99, 22, 1.7, '#bb6635');
  for (const n of [-1, 1]) {
    strip(c, 0.012, 0.986, n * 15.8, 4.5, '#9b784d');
    for (let i = 4; i < 202; i++) {
      const u = i / 205,
        a = pipeAt(u, n * 14.4),
        b = pipeAt(u + 0.004, n * 17.8);
      line(c, [a, b], i % 3 === 0 ? '#ffe0a0' : '#c6a470', 1.03);
    }
  }
  // Liquid droplets coalesce and flow back through the wick. Vapor flows the other way.
  for (let i = 0; i < 19; i++) {
    const u = 0.012 + 0.968 * ((i / 19 - ((time * 0.069) % 1) + 1) % 1),
      a = pipeAt(u, 14.5),
      b = pipeAt(Math.min(0.99, u + 0.011), 14);
    line(c, [a, b], i % 2 ? '#69c7dd' : '#a2e7ed', 1.9);
  }
  for (let j = 0; j < 18; j++) {
    const u = (j / 18 + time * 0.082) % 1;
    if (u > 0.91 || u < 0.028) continue;
    const n = 3.7 * Math.sin(j * 3 + time * 2.2),
      end = pipeAt(u, n),
      tail = pipeAt(Math.max(0.01, u - 0.018), n + 1.3);
    line(c, [tail, end], u < 0.48 ? '#ef8d4d' : '#89c4d1', 1.5);
    ellipse(c, end[0], end[1], 2.3, 1.35, u < 0.53 ? '#fff0b3' : '#c7f4ef');
  }
  // Nucleation and condensation are tied to different locations, not oppositely
  // animated arrows that suggest vapor and liquid share the central passage.
  for (let j = 0; j < 11; j++) {
    const phase = (j * 0.173 + time * 0.8) % 1,
      u = 0.06 + (j % 6) * 0.032;
    const pt = pipeAt(u + phase * 0.023, 11 - phase * 15);
    ellipse(
      c,
      pt[0],
      pt[1],
      1.1 + 2.1 * phase,
      1.2 + 1.55 * phase,
      null,
      phase > 0.5 ? '#ffdc88' : '#ee924a',
      0.85
    );
  }
  for (let j = 0; j < 6; j++) {
    const phase = (j * 0.24 + time * 0.65) % 1,
      pt = pipeAt(0.73 + (j % 4) * 0.045, 4.8 + phase * 8);
    vaporDrop(c, pt[0], pt[1], 1.2 + phase * 1.1, '#80ddec');
  }
  const focus = pipeAt(
    shot === 'boil' ? 0.165 : shot === 'travel' ? cam + 0.04 : shot === 'condense' ? 0.816 : cam,
    shot === 'wick' ? 15 : 0
  );
  if (hit > 0.1) {
    const s = 1.5 + 3.5 * hit;
    star(c, focus[0], focus[1], s, shot === 'boil' ? '#ffdb7f' : '#c6f1eb');
  }
  c.restore();
  let label, anchor;
  if (shot === 'boil') {
    label = 'HOT END';
    anchor = pipeAt(0.159, 21);
  }
  if (shot === 'travel') {
    label = 'VAPOR';
    anchor = pipeAt(cam + 0.075, 0);
  }
  if (shot === 'condense') {
    label = 'COOL END';
    anchor = pipeAt(0.81, 8);
  }
  if (shot === 'wick') {
    label = 'WET WICK';
    anchor = pipeAt(cam, 16);
  }
  leader(c, label, [ox + z * anchor[0], oy + z * anchor[1]], 98, 461, shot === 'boil' ? '#ffc369' : cyan);
}
function leader(c, word, point, lx, ly, color = cream) {
  const x = clamp(point[0], 8, W - 8),
    y = clamp(point[1], 145, 505);
  c.font = 'bold 12px Barlow, Arial, sans-serif';
  const w = c.measureText(word).width + 14;
  const left = clamp(lx - w / 2, 15, W - w - 15),
    center = lx;
  const near = ly > y ? ly - 10 : ly + 10;
  line(
    c,
    [
      [x, y],
      [x, (y + near) / 2],
      [center, near]
    ],
    ink,
    3.4
  );
  line(
    c,
    [
      [x, y],
      [x, (y + near) / 2],
      [center, near]
    ],
    color,
    1.05
  );
  ellipse(c, x, y, 2.6, 2.6, color, ink, 0.85);
  rect(c, left + 1, ly - 9, w, 21, '#070c1e');
  rect(c, left, ly - 10, w, 19, '#e9d3a8');
  rect(c, left + 1.1, ly - 9, w - 2.2, 16.8, '#283149');
  text(c, word, left + w / 2, ly - 1, 12, cream, 'center');
}
function airStream(c, P, time, heat, emphasis) {
  for (let n = 0; n < 12; n++) {
    const x = -76 + (n % 6) * 27,
      y = -9 + (n % 3) * 8,
      offset = Math.floor(n / 6) * 0.36;
    const u = (time * (0.7 + emphasis * 0.38) + n * 0.136 + offset) % 1;
    const trace = (s) => {
      const x2 = x + 5 * Math.sin(Math.PI * s);
      if (s < 0.54) {
        const t = s / 0.54;
        return [x2, y, 63 - 41 * t];
      }
      const t = (s - 0.54) / 0.46;
      return [x2 + 3 * t, y - (38 + y) * t, 22 - 10 * t + 4 * t * t];
    };
    const end = P(trace(u));
    line(
      c,
      [P(trace(Math.max(0, u - 0.12))), P(trace(Math.max(0, u - 0.06))), end],
      heat && u > 0.63 ? '#feb35b' : '#70c8e4',
      1.4 + emphasis * 0.6
    );
    if (n % 3 === 0) {
      const prev = P(trace(u - 0.012));
      const angle = Math.atan2(end[1] - prev[1], end[0] - prev[0]);
      c.save();
      c.translate(end[0], end[1]);
      c.rotate(angle);
      face(
        c,
        [
          [4, 0],
          [-2.5, -2.2],
          [-1, 0],
          [-2.5, 2.2]
        ],
        heat && u > 0.63 ? '#ffe095' : '#a8eef3'
      );
      c.restore();
    }
  }
}

function drawSprite(c, img, center, width) {
  const h = (width * img.height) / img.width;
  c.drawImage(img, center[0] - width / 2, center[1] - h / 2, width, h);
  return ([x, y]) => [center[0] + (x - 0.5) * width, center[1] + (y - 0.5) * h];
}
const shroudMask = [
  [84, 68],
  [105, 58],
  [122, 51],
  [151, 32],
  [273, 30],
  [304, 21],
  [386, 17],
  [412, 16],
  [434, 13],
  [548, 2],
  [577, 5],
  [607, 23],
  [615, 43],
  [614, 92],
  [609, 97],
  [615, 192],
  [622, 201],
  [622, 231],
  [611, 247],
  [587, 264],
  [581, 283],
  [550, 286],
  [374, 311],
  [348, 318],
  [324, 309],
  [193, 324],
  [173, 340],
  [110, 340],
  [90, 324],
  [90, 292],
  [84, 249],
  [80, 123]
];
const fanGeometry = [
  [240, 180, 111, 115],
  [475, 157, 107, 114]
];
function makeHardware(images) {
  if (!images.card || !images.fan || !images.board || !images.cooler) return null;
  const faceOnly = createCanvas(images.card.width, images.card.height),
    c = faceOnly.getContext('2d');
  c.save();
  path(c, shroudMask);
  c.clip();
  c.drawImage(images.card, 0, 0);
  c.restore();
  const contact = createCanvas(images.cooler.width, images.cooler.height),
    k = contact.getContext('2d');
  k.save();
  path(k, [
    [245, 239],
    [407, 222],
    [417, 231],
    [419, 368],
    [259, 387],
    [246, 380]
  ]);
  k.clip();
  k.drawImage(images.cooler, 0, 0);
  k.restore();
  return { ...images, faceOnly, contact };
}
function pictureRpm(time) {
  return time * (2.42 + Math.min(time, 5) * 0.19) + Math.max(0, time - 21) * 2.2;
}
function animatedCard(c, art, center, width, time, onlyShell = false) {
  const map = drawSprite(c, onlyShell ? art.faceOnly : art.card, center, width);
  const s = width / 624;
  c.save();
  c.translate(center[0] - width / 2, center[1] - (456 * s) / 2);
  c.scale(s, s);
  for (const [cx, cy, rx, ry] of fanGeometry) {
    c.save();
    c.translate(cx, cy);
    c.rotate(0.115);
    c.scale(rx, ry);
    c.beginPath();
    c.arc(0, 0, 1.013, 0, TAU);
    c.clip();
    const well = c.createRadialGradient(-0.17, -0.13, 0.07, 0, 0, 1);
    well.addColorStop(0, '#141927');
    well.addColorStop(0.82, '#101528');
    well.addColorStop(1, '#030611');
    rect(c, -1.02, -1.02, 2.04, 2.04, well);
    c.save();
    c.rotate(pictureRpm(time) + (cx > 400 ? 0.44 : 0));
    c.drawImage(art.fan, -1.01, -1.01, 2.02, 2.02);
    c.restore();
    c.restore();
    // Hold the metal cap's specular highlight in the lighting coordinates of the housing.
    c.save();
    c.beginPath();
    c.ellipse(cx, cy, 30, 31.7, 0.12, 0, TAU);
    c.clip();
    c.drawImage(art.card, 0, 0);
    c.restore();
  }
  c.restore();
  return map;
}
function hotBoard(c, art, center, w, time, heat = 1) {
  const at = drawSprite(c, art.board, center, w);
  // Real die corners measured on the generated PCB. Tint the silicon without tinting its package.
  const corners = [
    [0.541, 0.299],
    [0.69, 0.279],
    [0.694, 0.514],
    [0.542, 0.539]
  ].map(at);
  const mid = at([0.614, 0.407]),
    radius = w * 0.2;
  c.save();
  path(c, corners);
  c.clip();
  const g = c.createLinearGradient(
    mid[0] - radius * 0.5,
    mid[1] + radius * 0.5,
    mid[0] + radius * 0.45,
    mid[1] - radius * 0.5
  );
  g.addColorStop(0, '#a03231');
  g.addColorStop(0.25, '#fd6234');
  g.addColorStop(0.54, '#ffbf69');
  g.addColorStop(0.63, '#ffd184');
  g.addColorStop(0.85, '#f05e39');
  g.addColorStop(1, '#953132');
  c.globalAlpha = heat * 0.9;
  rect(c, 0, 0, W, H, g);
  c.globalAlpha = 0.16 * heat;
  for (let i = -5; i < 10; i++)
    line(
      c,
      [
        [mid[0] - radius + i * 6, mid[1] + radius],
        [mid[0] + radius + i * 6, mid[1] - radius]
      ],
      '#ffdd97',
      1.1
    );
  c.restore();
  if (heat > 0.35) {
    const pt = at([0.653, 0.28]);
    star(c, pt[0], pt[1], (3 + 1.5 * Math.sin(time * 4) ** 2) * Math.min(2.5, w / 330), '#ffe8a1');
  }
  return mid;
}
function hero(c, art, id, p, time, hit, planTitle) {
  if (!art) return geometricHero(c, id, p, time);
  if (id === 'load' || id === 'loop' || id === 'payoff') {
    if (id === 'load' && p > 0.24) {
      // Hard match cut onto a working fan at the first rise, then push into the cap.
      const w = mix(586, 708, ease((p - 0.24) / 0.76)),
        s = w / 624;
      const pos = [180 + (312 - 240) * s + mix(6, -9, p), 335 + (228 - 180) * s];
      animatedCard(c, art, pos, w, time);
      leader(c, 'AXIAL FAN', [179, 324], 250, 493);
    } else {
      const w =
        id === 'loop' ? mix(372, 339, p) : id === 'payoff' ? mix(436, 355, ease(p)) : mix(336, 366, p * 4);
      const ctr = [176 + (id === 'payoff' ? 5 * (1 - p) : 0), id === 'payoff' ? 345 : 337];
      const at = animatedCard(c, art, ctr, w, time);
      if (id === 'payoff') {
        outlet(c, at, 1, time);
        for (let j = 0; j < 8; j++) {
          const phase = (time * 1.15 + j * 0.143) % 1,
            base = at([0.38 + j * 0.055, 0.761 - j * 0.008]);
          const x = base[0] + 20 * phase,
            y = base[1] + 25 * phase;
          line(
            c,
            [
              [x - 3, y - 5],
              [x, y],
              [x + 3, y + 3]
            ],
            j % 2 ? '#67b7cb' : '#a4d9dc',
            1.1
          );
        }
      }
      if (id === 'load' && planTitle.length < 64) {
        const base = at([0.3, 0.78]);
        leader(c, 'GRAPHICS CARD', base, 96, 502);
      }
    }
    return;
  }
  if (id === 'lift' || id === 'rebuild') {
    const open = id === 'lift' ? ease((p - 0.13) / 0.72) : 1 - ease((p - 0.03) / 0.64);
    // Fans coast as their housing is seated, then catch on the shared fan sound.
    const rotorTime =
      id === 'rebuild'
        ? time - Math.min(Math.max(p - 0.49, 0), 0.22) * 2.3 + Math.pow(Math.max(0, p - 0.71), 2) * 4
        : time;
    const w = mix(349, 236, open),
      x = 181,
      y = 336;
    if (open < 0.035) {
      const at = animatedCard(c, art, [x, y], w, rotorTime);
      outlet(c, at, p > 0.69 ? ease((p - 0.69) / 0.16) : 0, time);
      return;
    }
    const b = [x + 23 * open, y + 101 * open],
      k = [x, y - 2 * open],
      sh = [x - 16 * open, y - 99 * open];
    const die = hotBoard(c, art, b, w, time, 0.79);
    drawSprite(c, art.cooler, k, w * 0.93);
    animatedCard(c, art, sh, w, rotorTime, true);
    if (open > 0.55) {
      const color = id === 'lift' ? '#ffb15f' : cyan;
      leader(c, id === 'lift' ? 'GPU DIE' : 'PCB', die, 72, 526, color);
      if (open > 0.8) leader(c, 'COOLER', [k[0] + w * 0.21, k[1] + w * 0.019], 279, 459);
    }
    return;
  }
  if (id === 'contact') {
    const w = mix(505, 622, ease(p)),
      cent = [180 - w * 0.104, 352 + w * 0.087];
    const mid = hotBoard(c, art, cent, w, time, 0.94);
    leader(c, 'SILICON DIE', mid, 83, 493, '#ffd990');
    // Opposite face of the cooler: a solid copper contact conducts heat before the sealed pipe evaporates.
    const cw = w * 0.82,
      target = [mid[0] + 47, mid[1] - 71 + 16 * ease(p)];
    const pos = [target[0] - (0.55 - 0.5) * cw, target[1] - ((0.745 - 0.5) * cw * 398) / 605];
    drawSprite(c, art.contact, pos, cw);
    leader(c, 'COLD PLATE', target, 266, 192, cream);
    for (let j = 0; j < 3; j++) {
      const phase = (time * 1.01 + j / 3) % 1,
        s = phase;
      const q = [mix(mid[0] + 11, target[0] - 3, s), mix(mid[1] - 8, target[1] + 13, s)];
      line(c, [[q[0] - 3, q[1] + 4], q], hit > 0.7 ? '#fff0ac' : '#ffac57', 1.8);
    }
    return;
  }
  if (id === 'fins') {
    const w = mix(406, 554, ease(p)),
      pos = [178 - 25 * p, 347 + 25 * p];
    const at = drawSprite(c, art.cooler, pos, w);
    // A traveling thermal tint is confined to the real fin faces.
    for (let j = 0; j < 13; j++) {
      const u = (j * 0.087 + time * 0.48) % 1,
        x = 0.225 + j * 0.048;
      const bottom = at([x, 0.55 - 0.09 * x]),
        top = at([x, 0.2 - 0.1 * x]);
      const q = [mix(bottom[0], top[0], u), mix(bottom[1], top[1], u)];
      line(c, [q, [q[0], q[1] - 5]], j % 3 ? '#ffb567' : '#ffe0a1', 1.1);
    }
    leader(c, 'ALUMINUM FINS', at([0.52, 0.34]), 234, 495);
    return;
  }
  if (id === 'air') {
    return airCutaway(c, art, p, time);
  }
}
function geometricHero(c, id, p, time) {
  const open = id === 'lift' ? ease((p - 0.15) / 0.75) : id === 'rebuild' ? 1 - ease(p / 0.75) : 0;
  const isMacro = id === 'fins' || id === 'air' || id === 'contact' || (id === 'load' && p > 0.24);
  const P = camera({
    x: 180,
    y: 354 + open * 36,
    zoom: isMacro ? 2.56 : 1.73,
    yaw: -0.33 + 0.08 * p,
    pitch: id === 'air' ? 0.54 : 0.81,
    target: id === 'contact' ? [-18, 0, 6] : id === 'load' && isMacro ? [-43, 0, 29] : [0, 0, 0]
  });
  board(c, P, id === 'payoff' ? 0.28 : 0.86, time);
  if (id === 'contact') {
    leader(c, 'SILICON DIE', P([-18, 0, 7]), 94, 479, '#ffcf88');
    return;
  }
  fins(c, P, open * 36);
  if (id === 'fins') leader(c, 'ALUMINUM FINS', P([12, 0, 27]), 216, 479);
  else if (id === 'air') {
    rotor(c, P, -16, 0, 74, time * 8, 0.9, false);
    airStream(c, P, time, true, 1);
  } else {
    cover(c, P, open * 78, time, 0.82);
    if (open > 0.7) leader(c, 'GPU DIE', P([-18, 0, 7]), 81, 486);
  }
}

function titleLines(c, value, size, maxWidth) {
  c.font = size + 'px Bevan, Georgia, serif';
  const result = [];
  let ln = '';
  for (const word of value.split(/\s+/)) {
    if (ln && c.measureText(ln + ' ' + word).width > maxWidth) {
      result.push(ln);
      ln = word;
    } else ln = ln ? ln + ' ' + word : word;
  }
  if (ln) result.push(ln);
  return result;
}
function placard(c, headline, detail) {
  const title = String(headline || '')
      .trim()
      .toUpperCase(),
    area = 319;
  let sz = 22,
    lines = titleLines(c, title, sz, area);
  while (sz > 11 && (lines.length > 2 || lines.some((x) => c.measureText(x).width > area)))
    lines = titleLines(c, title, --sz, area);
  const h = lines.length * (sz * 1.15) + 12,
    w = Math.min(337, Math.max(...lines.map((x) => c.measureText(x).width)) + 22);
  const x = (W - w) / 2,
    y = 63;
  function plate(dx, dy, color, r = 3) {
    face(c, clipped(x + dx, y + dy, w, h, r), color);
  }
  plate(2, 4, '#171222');
  plate(0, 1, '#8a5435');
  plate(0, -1, '#33283a');
  face(
    c,
    clipped(x + 2, y + 1, w - 4, h - 4, 2),
    gradient(c, 0, y, 0, y + h, [
      [0, '#fff5d1'],
      [0.4, '#fae8ba'],
      [1, '#edcea1']
    ]),
    '#ffdc91',
    0.7
  );
  for (let i = 0; i < 5; i++) {
    const sx = x + 4 + i * 2;
    line(
      c,
      [
        [sx, y + h - 4],
        [sx + 3, y + h - 6]
      ],
      '#d5ac79',
      0.52
    );
  }
  c.fillStyle = '#252034';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = sz + 'px Bevan, Georgia, serif';
  lines.forEach((s, i) => c.fillText(s, 180, y + 6 + (i + 0.5) * sz * 1.15, area));
  c.font = 'bold 12px Barlow, Arial, sans-serif';
  const sub = String(detail || '').toUpperCase(),
    subw = Math.min(296, c.measureText(sub).width + 25),
    yy = y + h + 4;
  face(
    c,
    [
      [180 - subw / 2, yy],
      [180 + subw / 2, yy],
      [180 + subw / 2 - 3, yy + 16],
      [180 - subw / 2 + 3, yy + 16]
    ],
    '#ad512f',
    '#3d2733',
    1
  );
  line(
    c,
    [
      [180 - subw / 2 + 2, yy + 1],
      [180 + subw / 2 - 2, yy + 1]
    ],
    '#ef9c53',
    0.85
  );
  c.fillStyle = '#fff0c6';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(sub, 180, yy + 8, subw - 10);
}
function temperature(timeline, time) {
  let temp = 55;
  const rise = [65, 76, 83],
    cool = [75, 67, 61];
  for (const c of timeline.cues) {
    if (c.at > time + 1e-5) break;
    if (c.event === 'temp-step') temp = rise[c.index];
    if (c.event === 'cool') temp = cool[c.index];
    if (c.event === 'resolve') temp = 58;
    if (c.event === 'loop') temp = 55;
  }
  return temp;
}
function thermalMeter(c, temp, p) {
  const x = 80,
    y = 470 + 4 * (1 - ease(p * 4)),
    w = 200,
    h = 59;
  line(
    c,
    [
      [174, 423],
      [174, y - 12],
      [x + 54, y - 12],
      [x + 54, y]
    ],
    ink,
    4
  );
  line(
    c,
    [
      [174, 423],
      [174, y - 12],
      [x + 54, y - 12],
      [x + 54, y]
    ],
    '#afc2c6',
    1.4
  );
  ellipse(c, 174, 423, 2.7, 2.7, cream, ink, 1);
  face(c, clipped(x + 2, y + 4, w, h, 5), '#030a19');
  face(c, clipped(x, y, w, h, 5), '#202c3e', '#c3a16b', 1.6);
  face(c, clipped(x + 4, y + 4, w - 8, h - 8, 3), '#121c30', '#546477', 0.8);
  text(c, 'SIMULATED DIE TEMP', x + 12, y + 15, 9.8, '#e8d7af');
  c.font = '24px Bevan, Georgia, serif';
  c.fillStyle = cream;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(temp + '°C', x + 10, y + 38);
  const start = x + 99,
    end = x + 184,
    mid = y + 38;
  line(
    c,
    [
      [start, mid],
      [end, mid]
    ],
    '#637285',
    8
  );
  line(
    c,
    [
      [start, mid],
      [end, mid]
    ],
    '#111b2b',
    5
  );
  const tip = mix(start, end, clamp((temp - 50) / 37));
  line(
    c,
    [
      [start, mid],
      [tip, mid]
    ],
    '#7adce3',
    4
  );
  ellipse(c, start - 2, mid, 6, 6, '#80d8dc', '#283c4c', 1);
  const mark = mix(start, end, (83 - 50) / 37);
  line(
    c,
    [
      [mark, mid - 7],
      [mark, mid + 6]
    ],
    '#ff9863',
    1
  );
  text(c, 'PEAK 83°C', x + 180, y + 15, 9.6, '#f7b17b', 'right');
}
function hud(c, temp, shot, hit) {
  const hot = temp >= 75,
    col = hot ? '#ffac5a' : temp >= 63 ? '#ffce79' : '#97dedb';
  // One persistent readout provides continuity across the exterior and all cutaways.
  const x = 25,
    y = 31;
  face(c, clipped(x, y, 154, 18, 2), '#1c253e', '#b79a71', 1.1);
  rect(c, x + 1, y + 1, 69, 16, '#dca459');
  text(c, 'SIM. GPU TEMP', x + 35, y + 9, 9.5, ink, 'center');
  text(c, String(temp) + '°C', x + 90, y + 9, 12, cream, 'center');
  const bars = Math.round((temp - 40) * 0.14);
  for (let i = 0; i < 7; i++)
    rect(c, 132 + i * 5.9, y + 12 - i * 0.9, 3.8, 4 + i * 0.9, i < bars ? col : '#36415b');
  const word = shot === 'payoff' ? 'COOLING' : shot === 'loop' || shot === 'load' ? 'LOAD ON' : 'UNDER LOAD';
  c.font = 'bold 10px Barlow, Arial, sans-serif';
  const w = c.measureText(word).width + 25;
  face(c, clipped(W - x - w, y, w, 18, 2), '#20283c', '#8b7f74', 1);
  ellipse(c, W - x - w + 8, y + 9, 2.4, 2.4, hit > 0.6 ? '#fff0c7' : col);
  text(c, word, W - x - w + 16, y + 9, 10, cream);
}
async function fetchHardware() {
  const entries = await Promise.all(
    ['card', 'cooler', 'board', 'fan', 'pipe'].map(async (key) => {
      try {
        return [
          key,
          await loadImage(fileURLToPath(new URL('./assets/gpu-cooling-' + key + '.png', import.meta.url)))
        ];
      } catch {
        return [key, null];
      }
    })
  );
  return makeHardware(Object.fromEntries(entries));
}
export async function createGpuCooling(plan) {
  const canvas = createCanvas(W, H),
    c = canvas.getContext('2d'),
    art = await fetchHardware(),
    timeline = coolingTimeline(plan);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  const bg = c.createRadialGradient(158, 314, 33, 184, 318, 375);
  bg.addColorStop(0, '#151e37');
  bg.addColorStop(0.43, '#11182f');
  bg.addColorStop(1, '#090e23');
  const fallbackTitle = plan.title || timeline.shots[0].headline;
  return (out, _scene, _index, _progress, _local, time, titleEdit) => {
    const { shot, progress } = coolingShotAt(timeline, time),
      id = shot.id;
    const frame = Math.floor(time * timeline.fps + 1e-6);
    let hit = 0;
    for (const cue of timeline.cues) {
      if (cue.frame > frame) break;
      if (frame - cue.frame < 6) hit = Math.max(hit, 1 - (frame - cue.frame) / 6);
    }
    c.save();
    rect(c, 0, 0, W, H, bg);
    const title = id === 'load' ? (titleEdit ?? fallbackTitle) : shot.headline;
    if (['boil', 'travel', 'condense', 'wick'].includes(id)) {
      if (art?.pipe) copperSection(c, art.pipe, id, progress, time, hit);
      else macro(c, id, progress, time, hit);
    } else hero(c, art, id, progress, time, hit, title);
    if (id === 'payoff') thermalMeter(c, temperature(timeline, time), progress);
    placard(c, title, shot.detail);
    hud(c, temperature(timeline, time), id, hit);
    c.restore();
    out.save();
    out.imageSmoothingEnabled = false;
    out.drawImage(canvas, 0, 0, out.canvas.width, out.canvas.height);
    out.restore();
  };
}

function copperSection(c, image, id, p, time, hit) {
  const camera = {
    boil: [0.135, 0.23, 980, 1180],
    travel: [0.25, 0.62, 1010, 1240],
    condense: [0.64, 0.716, 1150, 1300],
    wick: [0.68, 0.3, 1660, 1530]
  }[id];
  const cx = mix(camera[0], camera[1], ease(p)),
    width = mix(camera[2], camera[3], p),
    height = (width * image.height) / image.width;
  // Pixel-measured upper/lower inner edges keep the flow against the real copper wick around the bend.
  const edges = [
    [0.102, 0.52, 0.661],
    [0.13, 0.508, 0.661],
    [0.17, 0.502, 0.658],
    [0.28, 0.498, 0.653],
    [0.36, 0.501, 0.652],
    [0.4, 0.492, 0.652],
    [0.44, 0.486, 0.646],
    [0.48, 0.468, 0.632],
    [0.52, 0.43, 0.593],
    [0.56, 0.37, 0.543],
    [0.6, 0.335, 0.514],
    [0.64, 0.32, 0.508],
    [0.68, 0.32, 0.51],
    [0.741, 0.324, 0.508]
  ];
  const edge = (u, n) => {
    let j = 1;
    while (j < edges.length - 1 && edges[j][0] < u) j++;
    const a = edges[j - 1],
      b = edges[j];
    return mix(a[n], b[n], clamp((u - a[0]) / (b[0] - a[0])));
  };
  const center = (u) => (edge(u, 1) + edge(u, 2)) * 0.5;
  const cy = center(cx) + (id === 'wick' ? 0.16 : 0),
    angle =
      id === 'boil'
        ? mix(-0.09, -0.15, p)
        : id === 'travel'
          ? mix(-0.12, -0.035, p)
          : id === 'wick'
            ? 0.105
            : 0.025;
  function point(x, y) {
    const dx = (x - cx) * width,
      dy = (y - cy) * height;
    return [
      180 + dx * Math.cos(angle) - dy * Math.sin(angle),
      329 + dy * Math.cos(angle) + dx * Math.sin(angle)
    ];
  }
  c.save();
  c.translate(180, 329);
  c.rotate(angle);
  c.translate(-cx * width, -cy * height);
  c.drawImage(image, 0, 0, width, height);
  // All liquid and vapor pass inside the visible copper shell, via the central chamber and lining respectively.
  const inBore = (u, fraction) => [
    u * width,
    (center(u) + fraction * (edge(u, 2) - edge(u, 1)) * 0.5) * height
  ];
  const bore = [];
  for (let j = 0; j <= 40; j++) bore.push(inBore(0.109 + j * 0.0158, -1));
  for (let j = 40; j >= 0; j--) bore.push(inBore(0.109 + j * 0.0158, 1));
  c.save();
  path(c, bore);
  c.clip();
  const gas = gradient(c, 0.13 * width, 0, 0.73 * width, 0, [
    [0, '#a14c32'],
    [0.28, '#62384a'],
    [0.58, '#253451'],
    [1, '#234c60']
  ]);
  const shading = gradient(c, 0, (center(cx) - 0.1) * height, 0, (center(cx) + 0.1) * height, [
    [0, '#0c1526'],
    [0.47, '#ffffff00'],
    [1, '#101827']
  ]);
  c.fillStyle = gas;
  c.fillRect(0, 0, width, height);
  c.globalAlpha = 0.61;
  c.fillStyle = shading;
  c.fillRect(0, 0, width, height);
  c.globalAlpha = 1;
  // Large bright bubbles detach from the hot lining; curved wisps make the mass transport legible.
  for (let j = 0; j < 8; j++) {
    const cell = (j * 0.23 + time * 0.82) % 1,
      u = 0.118 + (j % 7) * 0.023 + 0.012 * cell;
    const [x, y] = inBore(u, 0.95 - 1.22 * cell),
      r = (0.009 + 0.022 * Math.sin(Math.PI * cell)) * height;
    c.beginPath();
    c.ellipse(x, y, r * 1.05, r, 0, 0, TAU);
    c.fillStyle = '#feb66635';
    c.fill();
    c.lineWidth = 1.5 + 0.4 * hit;
    c.strokeStyle = '#ffd492';
    c.stroke();
    ellipse(c, x - r * 0.27, y - r * 0.33, r * 0.2, r * 0.13, '#fff5c7');
  }
  for (let j = 0; j < 10; j++) {
    const u = 0.12 + ((j / 10 + time * 0.08) % 1) * 0.62,
      v = 0.42 * Math.sin(j * 4 + time * 2.2);
    const [x, y] = inBore(u, v),
      L = (0.03 + (j % 3) * 0.005) * width;
    c.save();
    c.translate(x, y);
    c.globalAlpha = 0.64;
    c.beginPath();
    c.moveTo(-L, 1);
    c.bezierCurveTo(-L * 0.68, -8, -L * 0.45, 6, -L * 0.12, -1);
    c.bezierCurveTo(2, -5, L * 0.1, -2, L * 0.2, 0);
    c.bezierCurveTo(L * 0.29, 3, L * 0.23, 5, L * 0.14, 5);
    c.strokeStyle = u < 0.44 ? '#ffce83' : '#b2e8ec';
    c.lineWidth = 2;
    c.stroke();
    c.restore();
  }
  for (let j = 0; j < 5; j++) {
    const cell = (j * 0.34 + time * 0.68) % 1,
      u = 0.625 + j * 0.025;
    const [x, y] = inBore(u, -0.8 + 1.64 * ease(cell));
    const s = (0.008 + 0.016 * ease(cell * 1.8)) * height;
    vaporDrop(c, x, y, s, '#87d4e5');
  }
  c.restore();
  // The wet front moves through the pores of the bottom wick. Hatch texture remains visible above the tint.
  for (let j = 0; j < 24; j++) {
    const u = 0.108 + 0.619 * ((j / 24 - ((time * 0.058) % 1) + 1) % 1),
      n = 0.018 + 0.005 * Math.sin(j * 2.7);
    const pts = Array.from({ length: 6 }, (_, i) => [
      width * (u + i * 0.002),
      (edge(u + i * 0.002, 2) + n + 0.002 * Math.sin(i + j)) * height
    ]);
    line(c, pts, j % 2 ? '#59afb8' : '#bde1ce', id === 'wick' ? 3.2 : 2);
    const a = pts[0];
    ellipse(c, a[0], a[1], id === 'wick' ? 3 : 1.8, 1.65, '#caf4e9');
  }
  c.restore();
  if (id === 'wick') {
    const target = point(cx, edge(cx, 2) + 0.027),
      lx = 86,
      ly = 459,
      r = 46;
    line(c, [target, [lx + 28, ly - 31]], cream, 1.2);
    ellipse(c, lx, ly, r + 3, r + 3, '#151c2b', '#bf9258', 2);
    c.save();
    c.beginPath();
    c.arc(lx, ly, r, 0, TAU);
    c.clip();
    const zoom = width * 3.25,
      hh = (zoom * image.height) / image.width;
    c.drawImage(image, lx - cx * zoom, ly - (edge(cx, 2) + 0.034) * hh, zoom, hh);
    for (let j = 0; j < 7; j++) {
      const stream = Array.from({ length: 21 }, (_, i) => [
        lx - r + i * r * 0.1,
        ly - 10 + j * 4 + Math.sin(i * 1.22 + j) * 2
      ]);
      line(c, stream, '#447c835c', 3.5);
      const f = (time * 1.7 + j * 0.12) % 1,
        k = Math.floor((1 - f) * 16);
      line(c, stream.slice(k, k + 5), '#8fdacb', 2.2);
    }
    c.restore();
    ellipse(c, lx, ly, r, r, null, cream, 1.1);
  }
  const words = { boil: 'EVAPORATOR', travel: 'WATER VAPOR', condense: 'CONDENSER', wick: 'LIQUID IN WICK' };
  const focus = id === 'boil' ? Math.max(cx, 0.17) : id === 'condense' ? 0.699 : cx + 0.026;
  leader(
    c,
    words[id],
    point(focus, id === 'wick' ? edge(focus, 2) + 0.025 : center(focus) + 0.015),
    id === 'boil' ? 84 : 242,
    481,
    id === 'boil' ? '#ffd392' : cyan
  );
}
function airflowStroke(c, pts, color, width, opacity = 1) {
  c.save();
  c.globalAlpha = opacity;
  line(c, pts, ink, width + 1.2);
  line(c, pts, color, width);
  c.restore();
}
function outlet(c, at, strength, time) {
  const port = at([0.84, 0.671]),
    scale = clamp(strength);
  const x = port[0],
    y = port[1],
    dx = Math.min(54, W - 9 - x);
  for (let j = 0; j < 3 && scale > 0.05; j++) {
    const pts = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      pts.push([x + dx * t * scale, y + 6 * j + 9 * t + Math.sin(t * 8 - time * 10 + j) * 3.2 * t * scale]);
    }
    airflowStroke(c, pts, '#fab66c', 2.6, scale * (0.53 + j * 0.07));
  }
  const bx = x + dx * 0.4,
    by = y + 8;
  const paper = [];
  for (let j = 0; j <= 10; j++) {
    const t = j / 10;
    paper.push([
      bx + 2 * t + dx * 0.66 * t * scale,
      by + 28 * t * (1 - scale) + 6 * t + Math.sin(8 * t - time * 14) * 4.2 * t * scale
    ]);
  }
  const back = paper.toReversed().map(([X, Y]) => [X - 4, Y + 5]);
  face(c, [...paper, ...back], '#fff1bd', '#362e35', 1);
  ellipse(c, bx, by, 1.9, 1.9, '#a2a39e', ink, 0.6);
}
function airCutaway(c, art, p, time) {
  const width = mix(395, 438, p);
  drawSprite(c, art.cooler, [197, 365], width);
  const n = 6,
    channel = (i) => [91 + i * 34, 295 - i * 3.2];
  // Expose a bank of parallel fin channels at the outlet. The air enters from the fan side.
  for (let j = 0; j < n; j++) {
    const [x, y] = channel(j);
    face(
      c,
      [
        [x - 9, y],
        [x + 19, y - 3],
        [x + 19, y + 91],
        [x - 9, y + 99]
      ],
      '#18263c'
    );
    face(
      c,
      [
        [x - 9, y],
        [x - 3, y - 3],
        [x - 3, y + 95],
        [x - 9, y + 99]
      ],
      '#838fa0',
      '#364353',
      0.6
    );
    line(
      c,
      [
        [x - 7, y],
        [x - 7, y + 97]
      ],
      '#dfe0d7',
      1.35
    );
    line(
      c,
      [
        [x + 18, y],
        [x + 18, y + 91]
      ],
      '#cba67b',
      1.2
    );
  }
  const trajectory = (j, u) => {
    const [x, y] = channel(j);
    if (u < 0.36) {
      const s = u / 0.36;
      return [mix(x - 54, x + 6, s), mix(155 + j * 0.8, y + 3, s)];
    }
    if (u < 0.7) {
      const s = (u - 0.36) / 0.34;
      return [x + 6, y + 3 + 91 * s];
    }
    const s = (u - 0.7) / 0.3;
    return [x + 6 + 53 * s * s + 5 * Math.sin(s * 5 - time * 7 + j) * s, y + 94 + 101 * s - 22 * s * s];
  };
  for (let j = 0; j < n; j++) {
    for (const [from, to, col] of [
      [0.04, 0.55, '#91e9fa'],
      [0.55, 0.72, '#d4d5aa'],
      [0.72, 0.99, '#ffac66']
    ]) {
      const a = Array.from({ length: 14 }, (_, i) => trajectory(j, mix(from, to, i / 13)));
      airflowStroke(c, a, col, from > 0.7 ? 5.5 : 4.3, j % 2 ? 0.64 : 0.84);
    }
    for (let k = 0; k < 2; k++) {
      const u = (time * 0.79 + j * 0.16 + k * 0.5) % 1;
      if (u < 0.04) continue;
      const pts = Array.from({ length: 6 }, (_, i) => trajectory(j, Math.max(0.01, u - 0.085 + i * 0.017)));
      const end = pts.at(-1),
        tail = pts.at(-2),
        color = u > 0.69 ? '#ffcca0' : '#c4f9ff';
      airflowStroke(c, pts, color, 3.2);
      c.save();
      c.translate(...end);
      c.rotate(Math.atan2(end[1] - tail[1], end[0] - tail[0]));
      face(
        c,
        [
          [5, 0],
          [-3, -3],
          [-1, 0],
          [-3, 3]
        ],
        color
      );
      c.restore();
    }
  }
  c.save();
  c.translate(134, 230);
  c.rotate(-0.145);
  c.scale(1, 0.38);
  ellipse(c, 0, 0, 113, 113, '#182236', '#9aa1b0', 4);
  c.rotate(pictureRpm(time));
  c.drawImage(art.fan, -108, -108, 216, 216);
  c.restore();
  leader(c, 'WARM AIR OUT', trajectory(4, 0.87), 241, 531, '#ffd291');
}
