import assert from 'node:assert/strict';
import test from 'node:test';
import { previousCut } from '../lib/studio/previous-cut.mjs';
import { planDraft } from './media/planner.mjs';

const child = { id: 'child', parentId: 'parent', accountId: 'acct-a', refId: 'ref-a' };
const parent = {
  id: 'parent',
  accountId: 'acct-a',
  refId: 'ref-a',
  mediaId: 'SECRET-object-id',
  title: 'My edited title',
  caption: 'Updated caption https://example.com/private /tmp/secret.png',
  trimStart: 2.5,
  trimEnd: 1,
  plan: {
    title: 'Old title',
    caption: 'Old caption',
    format: 'pixel-explainer',
    visualMode: 'pixel-score',
    motionArc: 'accelerating',
    soundPreference: 'score',
    artDirection: { path: '/tmp/seed' },
    scenes: [
      { headline: 'Trimmed entirely', duration: 2 },
      {
        headline: 'Inputs arrive',
        duration: 3,
        color: '#123456',
        marks: [{ private: 'a secret' }],
        presentation: { view: 'memory', framing: 'wide', path: '/private/art' },
      },
      {
        headline: 'Output',
        duration: 4,
        presentation: { view: 'payoff', framing: 'detail', transition: 'cut' },
      },
    ],
  },
};
test('a recut starts with the owner-edited copy and the visible composition after both trims', () => {
  const v = previousCut(child, parent, 'ref-a');
  assert.equal(v.title, 'My edited title');
  assert.equal(v.caption, 'Updated caption');
  assert.equal(v.duration, 5.5);
  assert.deepEqual(
    v.scenes.map((s) => [s.at, s.duration, s.headline, s.view]),
    [
      [0, 2.5, 'Inputs arrive', 'memory'],
      [2.5, 3, 'Output', 'payoff'],
    ],
  );
  assert.equal(v.scenes[0].color, '#123456');
  assert.equal(v.motionArc, 'accelerating');
  assert.doesNotMatch(JSON.stringify(v), /SECRET|https:|secret|private|marks|Old title|acct-a|ref-a|seed/i);
});
test('parent ownership, reference and identifier must all match. Projection stays bounded', () => {
  for (const bad of [{ accountId: 'other' }, { refId: 'other' }, { id: 'other' }, { mediaId: null }])
    assert.equal(previousCut(child, { ...parent, ...bad }, 'ref-a'), null);
  assert.equal(previousCut({ ...child, parentId: null }, parent, 'ref-a'), null);
  assert.equal(previousCut(child, parent, 'different'), null);
  const rows = Array.from({ length: 32 }, (_, i) => ({
    headline: i === 31 ? 'Finale' : 'Stage ' + i,
    detail: 'x'.repeat(300),
    duration: 1,
    presentation: { view: 'http://bad.example/secret' },
  }));
  const v = previousCut(
    child,
    { ...parent, trimStart: 0, trimEnd: 0, plan: { ...parent.plan, scenes: rows } },
    'ref-a',
  );
  assert.equal(v.scenes.length, 12);
  assert.equal(v.scenes.at(-1).headline, 'Finale');
  assert.equal(v.scenes[0].view, undefined);
  assert.ok(JSON.stringify(v).length < 2800);
});
test('planner receives the prior storyboard and explicit current direction separately', async () => {
  const captured = [];
  await assert.rejects(
    planDraft({
      previousCut: previousCut(child, parent, 'ref-a'),
      reference: { usable: true, mode: 'brief', summary: 'Explain GPUs.' },
      account: { handle: 'cut', name: 'Cutaway', about: 'Studio tech' },
      revisionDirection: 'Make the ending faster.',
      ask: async (instruction) => {
        captured.push(instruction);
        throw Error('capture only');
      },
    }),
    /capture only/,
  );
  assert.equal(captured.length, 1);
  assert.match(captured[0], /My edited title/);
  assert.match(captured[0], /Make the ending faster/);
  assert.match(captured[0], /Keep those choices/);
});
