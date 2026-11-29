import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { designSound, renderMusicBed } from './sound-design.mjs';
import { composeAudio } from './renderer.mjs';

function plan(diagram, status = 'analyzed') {
  const evidence = {
    status,
    description: 'Measured fixture audio.',
    events: [{ start: 0.5, end: 1.4, label: 'Power drill', confidence: 0.9 }],
    onsets: [0.5, 3.4]
  };
  return {
    diagram,
    audioMode: 'narration',
    audioCues: [0.5, 3.4],
    formatMapping: { audioEvidence: evidence },
    scenes: [
      {
        duration: 2,
        sourceStart: 0,
        sourceEnd: 2,
        presentation: { phase: 'exterior', reveal: 'cut', labels: 'none' }
      },
      {
        duration: 2,
        sourceStart: 2,
        sourceEnd: 4,
        presentation: {
          phase: 'operation',
          reveal: 'wipe',
          transitionSeconds: 0.2,
          labels: 'parts',
          labelDelay: 0.5
        }
      }
    ]
  };
}
function rms(buffer, start, end) {
  const rate = buffer.readUint32LE(24),
    from = Math.floor(start * rate),
    to = Math.floor(end * rate);
  let energy = 0;
  for (let i = from; i < to; i++) energy += (buffer.readInt16LE(44 + i * 2) / 32768) ** 2;
  return Math.sqrt(energy / (to - from));
}
test('CPU and GPU render distinct original effects at mapped scene changes and measured onsets', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'reel-sound-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  let prior;
  for (const diagram of ['cpu-instruction', 'gpu-parallel-lanes']) {
    const result = await composeAudio(plan(diagram), folder, 4);
    assert.equal(result.kind, 'original-effects');
    const wav = await readFile(result.output);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(rms(wav, 1.75, 1.9), 0);
    assert.ok(rms(wav, 2.037, 2.1) > 0.013, 'mapped transition should be audible in the WAV');
    assert.ok(rms(wav, 3.405, 3.455) > 0.008, 'mapped source onset should be audible in the WAV');
    assert.ok(rms(wav, 3.0, 3.035) > 0.007, 'part label reveal receives its own quieter tick');
    if (prior) assert.notDeepEqual(wav, prior);
    prior = wav;
  }
});
test('measured speech, silence, unavailable audio and explicit voice direction stay distinct', () => {
  const base = plan('cpu-instruction');
  assert.equal(designSound(base).mode, 'effects');
  base.formatMapping.audioEvidence.transcript = 'A drill motor spins the gears.';
  assert.equal(designSound(base).mode, 'narration');
  assert.equal(designSound({ ...base, voiceover: 'off' }).mode, 'effects');
  assert.equal(designSound(plan('gpu-parallel-lanes', 'unavailable')).mode, 'narration');
  assert.equal(designSound(plan('gpu-parallel-lanes', 'silent')).cues.length, 0);
  const manual = designSound({ ...plan('cpu-instruction', 'no_track'), voiceover: 'on' });
  assert.equal(manual.mode, 'narration');
  assert.equal(manual.score, false);
});

test('music-only references keep an original instrumental score whose pulse and strength follow reliable measurements', () => {
  const p = plan('gpu-parallel-lanes');
  const a = p.formatMapping.audioEvidence;
  a.duration = 4;
  a.events = [{ start: 0, end: 4, label: 'Music', confidence: 0.96 }];
  a.onsets = [0, 1, 2, 3];
  a.musicProfile = {
    tempoBpm: 120,
    pulseConfidence: 0.85,
    brightnessHz: 1300,
    toneShare: 0.7,
    levelCurve: [
      { at: 0, levelDb: -16 },
      { at: 2, levelDb: -16 }
    ]
  };
  assert.equal(designSound(p).mode, 'score');
  assert.equal(designSound({ ...p, voiceover: 'on' }).mode, 'narration');
  const first = renderMusicBed(p, 8000, 0, 32000);
  a.musicProfile.tempoBpm = 90;
  assert.notDeepEqual(first, renderMusicBed(p, 8000, 0, 32000));
  a.musicProfile.pulseConfidence = 0.2;
  const weak = renderMusicBed(p, 8000, 0, 32000);
  a.musicProfile.tempoBpm = 120;
  assert.deepEqual(weak, renderMusicBed(p, 8000, 0, 32000));
  a.musicProfile.levelCurve[0].levelDb = -35;
  const soft = renderMusicBed(p, 8000, 0, 32000);
  assert.ok(Math.abs(soft[120]) < Math.abs(weak[120]) * 0.3);
});

test('an instrumental reference with sparse detected attacks keeps drums, harmony and stereo energy past the last onset', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'reel-full-score-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const p = plan('gpu-parallel-lanes');
  p.scenes.forEach((s, i) => {
    s.duration = 6;
    s.sourceStart = 6 * i;
    s.sourceEnd = 6 * i + 6;
  });
  const a = p.formatMapping.audioEvidence;
  a.duration = 12;
  a.events = [{ start: 0, end: 12, label: 'Music', confidence: 0.98 }];
  a.onsets = [0.1, 1.1];
  a.musicProfile = {
    brightnessHz: 232,
    toneShare: 0.79,
    pulseConfidence: 0,
    levelCurve: [
      { at: 0, levelDb: -15 },
      { at: 12, levelDb: -15 }
    ]
  };
  const result = await composeAudio(p, folder, 12);
  assert.equal(result.channels, 2);
  const wav = await readFile(result.output),
    rate = wav.readUInt32LE(24);
  assert.equal(wav.readUInt16LE(22), 2);
  let power = 0,
    sidePower = 0,
    change = 0,
    peak = 0,
    previous = 0;
  for (let i = rate * 7; i < rate * 11; i++) {
    const l = wav.readInt16LE(44 + i * 4) / 32768,
      r = wav.readInt16LE(46 + i * 4) / 32768;
    const mid = (l + r) * 0.5,
      side = (l - r) * 0.5;
    power += mid * mid;
    sidePower += side * side;
    change += (mid - previous) ** 2;
    previous = mid;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
  }
  assert.ok(
    Math.sqrt(power / (4 * rate)) > 0.105,
    'music should retain a substantial bed well after the last measured attack'
  );
  assert.ok(sidePower / power > 0.002, 'upper instruments should occupy a useful stereo field');
  assert.ok(change / power > 0.009, 'the late arrangement should retain percussion and harmonic detail');
  assert.ok(peak > 0.32 && peak < 0.972, 'mixed sample headroom');
  assert.ok(
    designSound(p).cues.some((c) => c.kind === 'contact' && Math.abs(c.at - 6.035) < 0.001),
    'picture cues remain timed to the scene even for music-led clips'
  );

  const fullSide = new Float32Array(rate * 12),
    full = renderMusicBed(p, rate, 0, rate * 12, fullSide);
  const partSide = new Float32Array(rate),
    part = renderMusicBed(p, rate, 7, rate, partSide);
  assert.deepEqual(part, full.slice(7 * rate, 8 * rate));
  assert.deepEqual(partSide, fullSide.slice(7 * rate, 8 * rate));
});

test('account sound preferences override classified reference audio; explicit voice requests keep priority', () => {
  const silent = plan('cpu-instruction', 'silent');
  const musical = plan('gpu-parallel-lanes');
  musical.formatMapping.audioEvidence.events = [{ start: 0, end: 4, label: 'Music', confidence: 1 }];
  assert.equal(designSound({ ...musical, soundPreference: 'quiet' }).mode, 'quiet');
  assert.equal(renderMusicBed({ ...musical, soundPreference: 'quiet' }, 8000, 0, 8000), null);
  assert.equal(designSound({ ...musical, soundPreference: 'narration' }).mode, 'narration');
  assert.equal(designSound({ ...musical, soundPreference: 'score', voiceover: 'on' }).mode, 'narration');
  assert.equal(designSound({ ...musical, soundPreference: 'quiet', voiceover: 'on' }).score, false);
  assert.notEqual(
    designSound({ ...musical, soundPreference: 'narration', voiceover: 'off' }).mode,
    'narration'
  );
  for (const source of [
    silent,
    { format: 'animated-illustration', title: 'Water', scenes: [{ duration: 2 }] }
  ]) {
    const forced = { ...source, soundPreference: 'score' };
    assert.equal(designSound(forced).mode, 'score');
    assert.equal(designSound(forced).score, true);
    assert.ok(renderMusicBed(forced, 8000, 0, 8000)?.some((sample) => Math.abs(sample) > 0.03));
  }
});
test('pump contacts and generic shot accents use fixed, restrained timbres at their visible timestamps', async () => {
  const { createCueSheet } = await import('./editor-cues.mjs');
  const { mixOriginalCues } = await import('./sound-design.mjs');
  for (const [diagram, event, kind] of [
    ['peristaltic-pump', 'roller-pinch', 'roller'],
    ['original', 'shot-emphasis', 'soft-tap']
  ]) {
    const p = {
      diagram,
      format: 'pixel-explainer',
      visualMode: 'pixel-score',
      motionArc: 'accelerating',
      audioMode: 'score',
      scenes: Array.from({ length: 3 }, () => ({ duration: 1.5 }))
    };
    const picture = createCueSheet(p).cues.filter((c) => c.event === event);
    const cues = designSound(p).cues.filter((c) => c.event === event);
    assert.ok(cues.length >= 2);
    assert.deepEqual(
      cues.map((c) => c.at),
      picture.map((c) => c.at)
    );
    assert.ok(cues.every((c) => c.kind === kind && c.pitch === cues[0].pitch && c.gain <= 0.24));
    const rate = 8000,
      signal = mixOriginalCues([cues[0]], rate, 0, rate * 4),
      start = Math.round(cues[0].at * rate);
    assert.equal(
      signal.slice(0, start).some((v) => v !== 0),
      false
    );
    assert.ok(signal.slice(start, start + 320).some((v) => Math.abs(v) > 0.012));
  }
});
