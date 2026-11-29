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

test('a selected cooling cut keeps the original boards, account sound and source timing when the model repeats the old film', async () => {
  const boundaries = [0, 1, 3.5, 8, 16, 20, 22.5, 24.5, 25.5, 27.5, 28.12];
  const beats = boundaries.slice(1).map((end, i) => ({ start: boundaries[i], end, visual: 'A drill opens and returns.' }));
  const preference = 'Lead with instrumental music.';
  const plan = await planDraft({
    account: { name: 'Cutaway Works', visualMode: 'illustrated' },
    requestedTreatment: 'gpu-cooling',
    previousCut: { diagram: 'gpu-parallel-lanes', title: 'How does a GPU draw this?' },
    previousBoard: 'old.jpg',
    reference: { ...reference, frames: ['drill.jpg'], formatBlueprint: { duration: 28.12, beats } },
    direction: 'What keeps a GPU cool?', revisionDirection: 'Show the copper and let it breathe.',
    preferences: [{ dimension: 'sound', status: 'active', preference }],
    ask: async (prompt, schema, images) => {
      assert.deepEqual(images, ['drill.jpg', 'old.jpg']);
      assert.deepEqual(schema.properties.visualTreatment.enum, ['gpu-cooling']);
      assert.match(prompt, /liquid evaporates at the hot end/i);
      assert.match(prompt, /Show the copper and let it breathe/);
      assert.match(prompt, /How does a GPU draw this/);
      return {
        ...answer, diagram: 'original', visualTreatment: 'machine-cutaway', title: 'How a GPU draws a cable car',
        caption: 'Watch the gondola ride.', summary: 'A gondola gets drawn.', audioMode: 'score',
        creativeControls: { soundPreference: [proposal('score', 'preference-0', preference)] },
        scenes: beats.map((_, i) => ({ ...scene, referenceBeat: i + 1, role: 'Draw pixels', adaptation: 'Draw a cable car.', presentation: {} })),
      };
    },
  });
  assert.equal(plan.title, 'What keeps a GPU cool?');
  assert.equal(plan.visualTreatment, 'gpu-cooling');
  assert.equal(plan.diagram, 'gpu-parallel-lanes');
  assert.equal(plan.visualMode, 'pixel-score');
  assert.equal(plan.soundPreference, 'score');
  for (const copy of [plan.summary, plan.caption]) assert.match(copy, /heat pipe.*condenses.*fins.*fan/i);
  assert.doesNotMatch(JSON.stringify(plan), /cable car|gondola|draw pixels/i);
  assert.deepEqual(plan.scenes.map((s) => s.sourceStart), boundaries.slice(0, -1));
  assert.match(plan.formatMapping.mappedBeats.map(b => b.adaptation).join(' '), /evaporates.*vapor.*cool end.*wick.*air/i);
});

test('switching away from a cooling cut honors the old treatments and leaves an unrelated account alone', async () => {
  for (const requestedTreatment of ['diagram', 'machine-cutaway']) {
    const plan = await planDraft({ previousCut: { diagram: 'gpu-parallel-lanes', visualTreatment: 'gpu-cooling' }, requestedTreatment,
      reference, direction: 'GPU', account: { name: 'Cutaway Works' }, ask: fakePlanner({visualTreatment: 'gpu-cooling'}).ask });
    assert.equal(plan.diagram, 'gpu-parallel-lanes');
    assert.equal(plan.visualTreatment, requestedTreatment === 'diagram' ? undefined : requestedTreatment);
    assert.equal(plan.summary, undefined);
  }
  const other = await planDraft({ account: { name: 'Train Reviews' }, reference, direction: 'Steam railways',
    ask: fakePlanner({}, (_prompt, schema) => assert.equal(schema.properties.visualTreatment, undefined)).ask });
  assert.equal(other.format, 'animated-illustration');
  assert.equal(other.visualTreatment, undefined);
});

test('an owner can text an explicit thermal subject to a pixel-machine account without a prior cut', async () => {
  const account = { name: 'Cutaway Works', about: 'Pixel-art machine cutaways' };
  const ordinary = { name: 'Gadget Reviews', about: 'PC hardware reviews and buying guides' };
  const clip = { ...reference, summary: 'A source about a GPU cooler.', keywords: ['heat pipe'] };
  const scenarios = [
    { account, note: 'Show how a GPU cooler works.', wanted: true },
    { account, note: 'Follow the GPU heat pipe.', direction: 'GPUs', wanted: true },
    { account, note: 'Follow the GPU heat pipe.', direction: 'Follow the heat pipe.', wanted: true },
    { account, direction: 'What keeps a GPU cool?', wanted: true },
    { account, note: 'How does a GPU draw a frame?', wanted: false },
    { account, note: 'Make a cool GPU video.', wanted: false },
    { account, note: 'Show how the GPU draws a frame and for CPUs follow the heat pipe.', direction: 'GPUs', wanted: false },
    { account, note: 'Follow the GPU heat pipe.', direction: 'CPUs', wanted: false },
    { account, note: 'Follow the GPU heat pipe.', requestedTreatment: 'diagram', wanted: false },
    { account: ordinary, note: 'Show how a GPU cooler works.', wanted: false },
    { account, note: 'Use the original format.', preferences: [{dimension:'visual',preference:'Show the GPU cooler.'}], wanted: false },
  ];
  for (const { wanted, ...args } of scenarios) {
    const plan = await planDraft({ ...args, reference: clip, ask: fakePlanner({}).ask });
    assert.equal(plan.visualTreatment === 'gpu-cooling', wanted, JSON.stringify(args));
    if (wanted) assert.equal(plan.title, 'What keeps a GPU cool?');
  }
});

test('a fresh model-training cut uses the assigned account, the actual source beats and the held-out star catch', async () => {
  const stops = [0, 1, 3.5, 8, 16, 20, 22.5, 24.5, 25.5, 27.5, 28.12];
  const beats = stops.slice(1).map((end, i) => ({ start: stops[i], end, visual: 'A workshop drill opens.' }));
  const preference = 'Lead with instrumental music.';
  const plan = await planDraft({ account: { name: 'AI in Pixels', handle: '@ai', about: 'Pixel arcade lessons on AI.' },
    requestedTreatment: 'model-training', direction: 'Use a playful arcade game.', note: 'Use short captions.',
    preferences: [{ dimension: 'sound', status: 'active', preference }],
    reference: { ...reference, frames: ['source-board.jpg'], formatBlueprint: { duration: 28.12, beats } },
    ask: async (prompt, schema, images) => {
      assert.deepEqual(images, ['source-board.jpg']); assert.deepEqual(schema.properties.visualTreatment.enum, ['model-training']);
      assert.match(prompt, /Use short captions/); assert.match(prompt, /AI in Pixels/);
      assert.match(prompt, /freeze both weights before the star lands/i); assert.match(prompt, /speed multiplier/);
      return { ...answer, title: 'What keeps a GPU cool?', caption: 'GPU cooling', summary: 'A heat pipe.',
        visualTreatment: 'gpu-cooling', audioMode: 'score', creativeControls: {soundPreference:[proposal('score','preference-0',preference)]},
        scenes: beats.map((_,i) => ({...scene,referenceBeat:i+1,role:'Drill',adaptation:'Watch the GPU.',presentation:{}})) };
    },
  });
  assert.equal(plan.title, 'Can AI catch a star?'); assert.equal(plan.visualTreatment, 'model-training');
  assert.equal(plan.diagram,'model-training'); assert.equal(plan.visualMode,'pixel-score'); assert.equal(plan.soundPreference,'score');
  assert.match(plan.caption,/speed.*landing.*label.*two weights.*starting guess.*multiplier.*freezes.*new speed/is);
  assert.match(plan.summary, /Squared error/); assert.doesNotMatch(JSON.stringify(plan),/heat pipe|GPU/i);
  assert.deepEqual(plan.formatMapping.mappedBeats.map(b => b.sourceStart), stops.slice(0,-1));
  const mapped = plan.formatMapping.mappedBeats.map(b => b.adaptation).join(' ');
  assert.match(mapped,/real|actual|landed/i); assert.match(mapped,/loss.*weights.*Lock the weights.*new launch/is);
});

test('a model-training brief routes on an AI pixel account, while a source mention alone leaves the account style alone', async () => {
  const ai = {name:'ML in Pixels',about:'Machine learning through arcade examples.'};
  const source = {...reference,summary:'A source clip showing a model training on labeled examples.'};
  const pick = (args) => planDraft({account:ai,reference:source,ask:fakePlanner({}).ask,...args});
  assert.equal((await pick({note:'Show how a model learns from labeled examples.'})).visualTreatment,'model-training');
  assert.equal((await pick({direction:'Show model training.'})).visualTreatment,'model-training');
  assert.equal((await pick({direction:'CPUs',note:'Make one on CPUs and one on model training.'})).visualTreatment,undefined);
  assert.equal((await pick({note:'Compare the two camera angles.'})).visualTreatment,undefined);
  assert.equal((await pick({account:{name:'Train Reviews'},note:'How does model training work?'})).visualTreatment,undefined);
});
