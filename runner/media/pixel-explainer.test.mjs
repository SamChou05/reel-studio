import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createPixelPlate } from './pixel-explainer.mjs';

test('zooming toward the top of a CPU package keeps its full footer inside the frame', () => {
  const scene = {
    color: '#182a37',
    presentation: {
      phase: 'exterior',
      view: 'package',
      labels: 'parts',
      labelDelay: 0,
      progressStart: 0,
      progressEnd: 1,
      backdrop: 'plain'
    }
  };
  const draw = createPixelPlate({ diagram: 'cpu-instruction', scenes: [scene] });
  const frame = { width: 640, x: 0, y: 0, zoom: 1.4, focusX: 0.5, focusY: 0.05 };
  const paint = (labels) => {
    const canvas = createCanvas(640, 592);
    draw(
      canvas.getContext('2d'),
      { ...scene, presentation: { ...scene.presentation, labels } },
      0,
      0.2,
      1,
      1,
      frame
    );
    return canvas.data();
  };
  const annotated = paint('parts'),
    plain = paint('none');
  // This closed package has one external label, drawn in silver. Compare only its actual glyphs.
  const xs = [],
    ys = [];
  for (let i = 0; i < annotated.length; i += 4) {
    if (
      annotated[i] === 202 &&
      annotated[i + 1] === 217 &&
      annotated[i + 2] === 213 &&
      (annotated[i] !== plain[i] ||
        annotated[i + 1] !== plain[i + 1] ||
        annotated[i + 2] !== plain[i + 2])
    ) {
      xs.push((i / 4) % 640);
      ys.push(Math.floor(i / 4 / 640));
    }
  }
  assert.ok(xs.length, 'the footer must remain visible');
  const width = Math.max(...xs) - Math.min(...xs) + 1;
  const height = Math.max(...ys) - Math.min(...ys) + 1;
  assert.ok(
    width >= 340 && height >= 26,
    'all 17 three-by-five glyph cells retain their full height and width'
  );
  assert.ok(
    Math.max(...ys) < 584 && Math.min(...xs) > 8 && Math.max(...xs) < 632,
    'footers have a safe margin'
  );
});
