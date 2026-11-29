// Story and contact frames for the heat-pipe cooler episode. Frame zero is the
// full film's origin even when the viewer trims the beginning of their export.
const fps = 24;
const referenceSeconds = 28.125;
const shots = [
  ['load', 0, 'WHAT KEEPS A GPU COOL?', 'The chip heats up under load'],
  ['lift', 2.92, 'UNDER THE FANS', 'Lift the cooler'],
  ['contact', 5.04, 'WHERE DOES HEAT GO?', 'From the chip into copper'],
  ['boil', 8.16, 'IT BOILS INSIDE', 'Liquid evaporates at the hot end'],
  ['travel', 11.4, 'FOLLOW THE VAPOR', 'It carries heat along the pipe'],
  ['condense', 14.05, 'BACK TO LIQUID', 'Vapor releases heat at the cool end'],
  ['wick', 16.45, 'HOW DOES IT GET BACK?', 'A porous wick draws liquid back'],
  ['fins', 18.5, 'WHY SO MANY FINS?', 'More metal meets the air'],
  ['air', 20.4, 'PUSH AIR THROUGH', 'Moving air carries the heat away'],
  ['rebuild', 23.05, 'ALL TOGETHER', 'Chip, pipe, fins, fan'],
  ['payoff', 25.35, 'WATCH THE TEMPERATURE', 'Heat leaves the card'],
  ['loop', 27.35, 'ANOTHER FRAME', 'The cycle keeps going'],
];
const events = [
  ['load-hit', 'Apply load', 0.08],
  ['temp-step', 'Temperature rises', 0.72, 1.48, 2.23],
  ['latch', 'Release the mount', 2.92],
  ['lift', 'Lift the cooler', 3.42],
  ['contact', 'Reveal the copper contact', 5.04],
  ['heat-pulse', 'Heat enters the plate', 5.85, 6.85, 7.64],
  ['boil', 'Liquid begins to boil', 8.16],
  ['bubble', 'Vapor forms', 8.84, 9.66, 10.42],
  ['vapor', 'Vapor moves down the pipe', 11.4, 12.33, 13.19],
  ['condense', 'Vapor condenses', 14.05],
  ['drop', 'Liquid reaches the wick', 14.72, 15.30, 15.9],
  ['wick', 'Liquid returns to the hot end', 16.45, 17.20, 17.90],
  ['fins', 'Heat spreads through the fins', 18.5, 19.16, 19.77],
  ['air', 'Air passes between the fins', 20.4, 21.17, 21.87, 22.42],
  ['latch-back', 'Reassemble the cooler', 23.05, 23.58, 24.13],
  ['fan-catch', 'Fans spin up', 24.65],
  ['cool', 'Temperature falls', 25.35, 25.92, 26.48],
  ['resolve', 'Cooling catches up', 26.92],
  ['loop', 'Return to the load', 27.35],
];

export function coolingTimeline(plan) {
  const sceneDuration = plan.scenes?.reduce((sum, scene) => sum + scene.duration, 0);
  const duration = sceneDuration || plan.duration || referenceSeconds;
  if (!Number.isFinite(duration) || duration <= 0) throw new RangeError('Invalid GPU cooling duration.');
  const frames = Math.ceil(duration * fps - 1e-7);
  const atFrame = (time) => Math.min(frames - 1, Math.round(time * duration * fps / referenceSeconds));
  const cut = shots.map(([id, time, headline, detail], index) => {
    const startFrame = atFrame(time);
    const endFrame = index + 1 < shots.length ? atFrame(shots[index + 1][1]) : frames;
    return { id, startFrame, endFrame, start: startFrame / fps, end: Math.min(duration, endFrame / fps), headline, detail };
  });
  const cues = events.flatMap(([event, label, ...times]) => times.map((time, index) => {
    const frame = atFrame(time);
    return { event, label, index, frame, at: frame / fps };
  }));
  return { duration, fps, shots: cut, cues };
}

export function coolingShotAt(timeline, time) {
  const frame = Math.floor(time * fps + 1e-7);
  const shot = timeline.shots.find((s) => frame < s.endFrame) || timeline.shots.at(-1);
  const progress = Math.max(0, Math.min(1, (time - shot.start) / Math.max(1 / fps, shot.end - shot.start)));
  return { shot, progress };
}
