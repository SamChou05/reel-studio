import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createModelTraining } from './model-training-picture.mjs';

test('the rover returns to the edited opening picture before the full film loops', async () => {
  for (const duration of [28.125, 17.25]) {
    const plan = { scenes: [{ duration }], title: 'Can AI catch a star?' };
    const draw = await createModelTraining(plan);
    const canvas = createCanvas(360, 640);
    const ctx = canvas.getContext('2d');
    const frame = (time, openingTitle) => {
      draw(ctx, null, 0, 0, 0, time, openingTitle);
      return Buffer.from(canvas.data());
    };
    const customTitle = 'How does this rover learn?';
    const first = frame(0, customTitle);
    assert.ok(!first.equals(frame(0)), 'an edited title must override the plan title');
    assert.ok(!first.equals(frame(duration * 26.5 / 28.125, customTitle)), 'the catch must retain its own picture');
    assert.ok(!first.equals(frame(duration * 27.55 / 28.125, customTitle)), 'the rover must move before docking');
    const last = Math.ceil(duration * 24) - 1;
    for (const index of [last - 2, last - 1, last]) {
      assert.ok(first.equals(frame(index / 24, customTitle)), 'the opening and ending poses and captions must match');
    }
  }
});
