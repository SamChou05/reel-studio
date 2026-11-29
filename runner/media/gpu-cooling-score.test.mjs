import assert from 'node:assert/strict';
import test from 'node:test';
import { coolingTimeline } from './gpu-cooling-timeline.mjs';
import { designSound, mixOriginalCues, renderMusicBed } from './sound-design.mjs';

const duration = 28.125;
const plan = { visualTreatment: 'gpu-cooling', audioMode: 'score', scenes: [{ duration }] };
const rate = 12000;

function levelAt(pcm, offset, length, midi) {
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  let real = 0,
    imaginary = 0;
  for (let i = 0; i < length; i++) {
    const angle = (2 * Math.PI * frequency * i) / rate;
    const weighted = pcm[offset + i] * Math.sin((Math.PI * i) / length) ** 2;
    real += weighted * Math.cos(angle);
    imaginary += weighted * Math.sin(angle);
  }
  return Math.hypot(real, imaginary) / length;
}

test('the repeated cooling melody is audible at the opening, copper reveal and final major variation', () => {
  const frames = Math.round(rate * duration),
    output = renderMusicBed(plan, rate, 0, frames);
  const timeline = coolingTimeline(plan);
  const timeOf = (event) => timeline.cues.find((cue) => cue.event === event).at;
  for (const [event, next, beats, third] of [
    ['load-hit', 'latch', 4, 77],
    ['contact', 'boil', 5, 77],
    ['fan-catch', 'resolve', 6, 78]
  ]) {
    const start = timeOf(event),
      beat = (timeOf(next) - start) / beats;
    for (const [position, pitch] of [
      [0, 69],
      [0.72, 74],
      [1.5, third],
      [2.75, 76]
    ]) {
      const offset = Math.round(rate * (start + position * beat + 0.045)),
        length = Math.round(rate * 0.095);
      const foreground = levelAt(output, offset, length, pitch);
      const neighbors = [pitch - 1, pitch + 1].map((note) => levelAt(output, offset, length, note));
      assert.ok(foreground > 0.005 && foreground > Math.max(...neighbors) * 2, `${event} note ${pitch}`);
    }
  }
});

test('cooling foley starts on the shared action frames and cropped score and material sounds retain their phases', () => {
  const { cues } = designSound(plan),
    clock = coolingTimeline(plan);
  assert.deepEqual(
    cues.map(({ event, frame, at }) => [event, frame, at]),
    clock.cues.map(({ event, frame, at }) => [event, frame, at])
  );
  const sampleCount = Math.round(duration * rate),
    side = new Float32Array(sampleCount);
  const score = renderMusicBed(plan, rate, 0, sampleCount, side),
    effects = mixOriginalCues(cues, rate, 0, sampleCount);
  for (const start of [2.97, 8.26, 18.56, 24.74]) {
    const samples = Math.round(rate * 0.3),
      offset = Math.round(start * rate),
      croppedSide = new Float32Array(samples);
    assert.deepEqual(
      renderMusicBed(plan, rate, start, samples, croppedSide),
      score.slice(offset, offset + samples)
    );
    assert.deepEqual(croppedSide, side.slice(offset, offset + samples));
    assert.deepEqual(mixOriginalCues(cues, rate, start, samples), effects.slice(offset, offset + samples));
  }
  for (const cue of cues) {
    const start = Math.max(0, cue.at - 0.015),
      sample = mixOriginalCues([cue], rate, start, Math.round(rate * 0.25));
    const expected = Math.round(cue.at * rate) - Math.round(start * rate);
    assert.ok(sample.slice(0, expected).every((x) => x === 0));
    assert.ok(
      sample.slice(expected).some((x) => Math.abs(x) > 0.001),
      cue.event
    );
  }
});

test('cooling respects explicit silence, narration and original effects-only playback', () => {
  const silent = { ...plan, soundPreference: 'quiet' };
  assert.deepEqual(designSound(silent), { mode: 'quiet', score: false, cues: [] });
  assert.equal(renderMusicBed(silent, rate, 0, 120), null);
  const narration = designSound({ ...plan, voiceover: 'on' }),
    instrumental = designSound(plan);
  assert.equal(narration.mode, 'narration');
  assert.ok(narration.cues.every((c, i) => c.gain < instrumental.cues[i].gain));
  const effects = designSound({
    ...plan,
    formatMapping: {
      audioEvidence: {
        status: 'analyzed',
        events: [{ label: 'Power drill', confidence: 0.99, start: 0, end: 2 }]
      }
    }
  });
  assert.equal(effects.mode, 'effects');
  assert.equal(effects.score, false);
});
