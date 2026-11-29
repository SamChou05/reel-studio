import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCreativePreferences } from './account-learning.mjs';

test('an ordinary topic or an edit does not call the subscription model', async () => {
  const unexpected = () => {
    throw Error('unexpected model call');
  };
  assert.deepEqual(
    await extractCreativePreferences(
      { kind: 'creation', feedback: 'Make a video about GPUs and one for CPUs' },
      unexpected,
    ),
    [],
  );
  assert.deepEqual(
    await extractCreativePreferences({ kind: 'edit', feedback: 'Shorter captions' }, unexpected),
    [],
  );
});
test('extraction uses only quoted owner feedback, prior matching guidance, and known creative dimensions', async () => {
  const note = 'For this account I prefer pixel art, with sound that follows movement.';
  const base = {
    slot: 'visual.style',
    preference: 'Use pixel art.',
    quote: 'I prefer pixel art',
    scope: 'account',
    valueKey: 'pixel-art',
  };
  const run = async (prompt, schema) => {
    assert.ok(prompt.includes(note));
    assert.ok(prompt.includes('previous-value'));
    assert.equal(schema.properties.suggestions.type, 'array');
    return {
      suggestions: [
        base,
        { ...base, slot: 'sound.music', quote: 'silent jazz' },
        { ...base, slot: 'business.metrics' },
        { ...base, slot: 'copy.caption', valueKey: '../../unsafe' },
      ],
    };
  };
  assert.deepEqual(
    await extractCreativePreferences(
      {
        kind: 'feedback',
        feedback: note,
        preferences: [{ slot: 'visual.style', preference: 'Test.', valueKey: 'previous-value' }],
      },
      run,
    ),
    [base],
  );
});
