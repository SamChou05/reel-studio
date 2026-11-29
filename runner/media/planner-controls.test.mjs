import assert from 'node:assert/strict';
import test from 'node:test';
import { planDraft } from './planner.mjs';

const reference = {
  usable: true,
  mode: 'brief',
  summary: 'A train accelerates. The reference plays music with increasingly fast cuts.',
  keywords: ['train']
};
const mark = {
  shape: 'rectangle',
  x: 50,
  y: 50,
  w: 20,
  h: 12,
  rotation: 0,
  color: '#998877',
  motion: 'fixed',
  travel: 0,
  label: ''
};
const scene = {
  headline: 'Watch the wheels',
  detail: 'The rails guide the wheel.',
  narration: 'Watch the wheel move down the rail.',
  duration: 5,
  color: '#223344',
  motif: 'rise',
  marks: [mark]
};
const answer = {
  title: 'Steel wheels',
  caption: 'A concrete example.',
  diagram: 'standard',
  scenes: [scene, scene, scene, scene]
};
const proposal = (value, source, quote) => ({ value, source, quote });
function fakePlanner(reply, inspect = () => {}) {
  let calls = 0;
  return {
    ask: async (prompt, schema) => {
      assert.equal(++calls, 1);
      inspect(prompt, schema);
      return { ...answer, ...reply };
    },
    verify: () => assert.equal(calls, 1)
  };
}

test('a generic text-only recut applies grounded controls before conflicting active account guidance', async () => {
  const revisionDirection =
    'Paint the illustrations by hand. Hold an even pace. Have a narrator explain the changes.';
  const note = 'Let the editing speed up toward the finish.';
  const preferences = [
    { dimension: 'visual', slot: 'visual.style', preference: 'Use chunky low-resolution sprites.' },
    { dimension: 'sound', slot: 'sound.music', preference: 'Lead with instrumental music.' }
  ];
  const model = fakePlanner(
    {
      creativeControls: {
        visualMode: [
          proposal('pixel-score', 'preference-0', preferences[0].preference),
          proposal('illustrated', 'current-cut', 'Paint the illustrations by hand')
        ],
        soundPreference: [
          proposal('score', 'preference-1', preferences[1].preference),
          proposal('narration', 'current-cut', 'Have a narrator explain the changes')
        ],
        motionArc: [
          proposal('accelerating', 'owner-brief', note),
          proposal('steady', 'current-cut', 'Hold an even pace')
        ]
      }
    },
    (prompt, schema) => {
      assert.ok(schema.properties.creativeControls.required.includes('motionArc'));
      assert.ok(schema.properties.scenes.items.properties.narration);
      assert.ok(!schema.properties.audioMode);
      assert.ok(prompt.includes('actual desired editing choices'));
    }
  );
  const plan = await planDraft({
    account: { name: 'Machine shop' },
    reference,
    revisionDirection,
    note,
    preferences,
    ask: model.ask
  });
  model.verify();
  assert.equal(plan.format, 'animated-illustration');
  assert.equal(plan.soundPreference, 'narration');
  assert.equal(plan.motionArc, 'steady');
  assert.equal(plan.visualMode, 'illustrated');
  assert.equal(plan.scenes[0].narration, scene.narration);
});

test('active visual memory can select the pixel diagram schema without any pixel term in the source', async () => {
  const preference = 'Draw it like an old handheld game, with chunky sprites.';
  const model = fakePlanner(
    {
      diagram: 'original',
      creativeControls: { visualMode: [proposal('pixel-score', 'preference-0', preference)] }
    },
    (_prompt, schema) => {
      assert.ok(schema.properties.diagram.enum.includes('original'));
      assert.ok(schema.properties.scenes.items.properties.marks.items.properties.travel);
    }
  );
  const plan = await planDraft({
    account: { name: 'Pocket studio' },
    reference,
    preferences: [{ slot: 'visual.style', dimension: 'visual', preference }],
    ask: model.ask
  });
  model.verify();
  assert.equal(plan.format, 'pixel-explainer');
  assert.equal(plan.visualMode, 'pixel-score');
  assert.equal(plan.motionArc, undefined);
});

test('source measurements, an unrelated topic and synchronized effects cannot fabricate owner controls', async () => {
  const note = 'Explain how a train accelerates. Sync the impacts to the music.';
  const preference = {
    slot: 'sound.sync',
    dimension: 'sound',
    preference: 'Synchronize effects with the changing image.'
  };
  const formatBlueprint = {
    duration: 4,
    style: 'Pixel art',
    pacing: 'Steadily accelerating edits.',
    beats: [{ start: 0, end: 4, visual: 'A wheel rolls forward.' }],
    audioEvidence: { status: 'analyzed', events: [{ label: 'Music', confidence: 0.97, start: 0, end: 4 }] }
  };
  const model = fakePlanner({
    audioMode: 'score',
    diagram: 'standard',
    scenes: [
      {
        ...scene,
        referenceBeat: 1,
        role: 'intro',
        adaptation: 'Follow a wheel',
        presentation: { phase: 'exterior', view: 'phase', progressStart: 0, progressEnd: 1 }
      }
    ],
    creativeControls: {
      motionArc: [
        proposal('accelerating', 'owner-brief', 'a train accelerates'),
        proposal('accelerating', 'reference', formatBlueprint.pacing)
      ],
      soundPreference: [
        proposal('score', 'preference-0', preference.preference),
        proposal('score', 'owner-brief', 'Sync the impacts to the music')
      ],
      visualMode: [proposal('pixel-score', 'owner-brief', 'Pixel art')]
    }
  });
  const plan = await planDraft({
    account: { name: 'Rails' },
    reference: { ...reference, formatBlueprint },
    preferences: [preference],
    note,
    ask: model.ask
  });
  model.verify();
  assert.equal(plan.audioMode, 'score');
  assert.equal(plan.formatMapping.sourcePacing, formatBlueprint.pacing);
  for (const key of ['motionArc', 'soundPreference', 'visualMode'])
    assert.equal(Object.hasOwn(plan, key), false);
});

test('learned silence applies to a regular plan without any visual brief or blueprint', async () => {
  const preference = {
    slot: 'sound.custom-1',
    dimension: 'sound',
    preference: 'Keep the entire soundtrack silent.'
  };
  const model = fakePlanner(
    { creativeControls: { soundPreference: [proposal('quiet', 'preference-0', preference.preference)] } },
    (_prompt, schema) => {
      assert.equal(schema.properties.diagram, undefined);
      assert.ok(schema.properties.creativeControls);
    }
  );
  const plan = await planDraft({
    account: { name: 'Railways' },
    reference,
    preferences: [preference],
    ask: model.ask
  });
  model.verify();
  assert.equal(plan.soundPreference, 'quiet');
  assert.equal(plan.visualMode, undefined);
  assert.equal(plan.motionArc, undefined);
});

test('an ordinary account with an unrelated visual topic and observed preferences keeps a standard plan', async () => {
  const model = fakePlanner({}, (prompt, schema) => {
    assert.equal(schema.properties.diagram, undefined);
    assert.ok(!prompt.includes('Bring back the blocky sprite style.'));
  });
  const plan = await planDraft({
    account: { name: 'Display science' }, reference,
    note: 'Explain how a graphics card writes four pixels to memory.',
    preferences: [{ dimension: 'visual', slot: 'visual.style', status: 'observed', preference: 'Bring back the blocky sprite style.' }],
    ask: model.ask
  });
  model.verify();
  assert.equal(plan.format, 'animated-illustration');
  for (const key of ['visualMode', 'soundPreference', 'motionArc']) assert.equal(Object.hasOwn(plan,key), false);
});

test('a physical GPU treatment carries the matching scene renderer when the model calls the artwork original', async () => {
  const model = fakePlanner({diagram: 'original', visualTreatment: 'machine-cutaway'});
  const plan = await planDraft({account:{name:'Chip workshop',about:'Original pixel-art machines'}, reference,
    direction:'GPUs', revisionDirection:'Open up a physical GPU on a workbench.', ask:model.ask});
  assert.equal(plan.diagram,'gpu-parallel-lanes');
  assert.equal(plan.visualTreatment,'machine-cutaway');
  model.verify();
});
