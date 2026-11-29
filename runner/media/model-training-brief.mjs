import { trainingTimeline } from './model-training-timeline.mjs';
import { trainingTitle } from './model-training-topic.mjs';
import { fitShotCopy } from './shot-copy.mjs';

const caption = 'Sideways speed is the input. The actual landing is the label. Each miss helps tune two weights, the starting guess and the speed multiplier. The rover then freezes both and catches a star launched at a new speed.';
const summary = 'The rover predicts a landing from sideways speed. Squared error measures its miss against the labeled landing. Repeated examples tune the starting guess and speed multiplier. On a new launch the rover uses those weights without updating them.';
const wrongSubject = /\b(?:heat pipe|gondola|cable car|gpu|cooling fins|drill bit|backpropagates? through layers)\b/i;
const sceneTopic = (s) => /\b(?:rover|stars?|launch\w*|label\w*|prediction|predict\w*|loss|weights?|examples?|guesses?|caught|catch|training|landing|dials?|multiplier)\b/i.test(s) && !wrongSubject.test(s);
function explains(words) {
  if (typeof words !== 'string' || !sceneTopic(words)) return false;
  return /speed/i.test(words) && /land|label/i.test(words) && /miss|error|loss/i.test(words) &&
    /start|bias|offset/i.test(words) && /multipli|scale|gain/i.test(words) && /new|unseen|held[ -]out/i.test(words) &&
    /froz|freez|lock|fixed|unchanged|without (?:an? )?(?:updat|retrain|training)|no (?:more )?updat/i.test(words);
}

export function trainingBrief(duration) {
  const { shots } = trainingTimeline({ duration });
  return [
    'Direct an original pixel arcade film for the destination account. Open with “Can AI catch a star?” and identify model training in a short subtitle or caption. A rover predicts where a gold star will land from its sideways launch speed. The real landing is its label. The guess minus the label is error; the squared error is the loss in this example. Start position (bias) plus speed multiplier times sideways speed predicts position. Training adjusts BOTH weights based on the error; repeat across different labeled speeds. On the held-out launch freeze both weights before the star lands. Never use the test label to update them, or claim all AI or every future launch will work.',
    'Use the account’s voice and its current pacing and sound direction. Write a short social caption a newcomer can understand. In each referenceBeat describe how the timed reference shot becomes this game. Reserve the held-out catch for the end. The original reference is a style and timing example. These are the actual shots, in seconds.',
    JSON.stringify(shots.map(({ start, end, headline, detail }) => ({ start, end, headline, detail }))),
  ].join('\n');
}

export function trainingCopy(result, schedule) {
  if (!Array.isArray(result.scenes) || !result.scenes.length) return result;
  return {
    ...result,
    title: typeof result.title === 'string' && /star/i.test(result.title) && /catch|caught/i.test(result.title) && !wrongSubject.test(result.title) ? result.title : trainingTitle,
    caption: explains(result.caption) ? result.caption : caption,
    summary: explains(result.summary) ? result.summary : summary,
    scenes: fitShotCopy(result.scenes, schedule, trainingTimeline, sceneTopic),
  };
}
