import { coolingTimeline } from './gpu-cooling-timeline.mjs';

const question = 'What keeps a GPU cool?';
const explanation = 'Heat from the GPU die evaporates liquid in a sealed heat pipe. The vapor condenses under the fins. A fan moves air through the fins and carries the heat away.';
const thermal = /\b(?:cool\w*|heat\w*|hot|temperatures?|thermal|copper|vapou?r|evaporat\w*|condens\w*|boil\w*|wicks?|fins?|fans?|airflow)\b/i;
const oldFilm = /\b(?:cable[ -]?cars?|gondolas?|ski lifts?|VRAM|ALU|frame ?buffers?|shaders?|parallel lanes?|pixel writes?|output jacks?|pixel packets?)\b|draw(?:s|ing)? (?:a |each |this )?(?:frame|image|pixel)/i;
const onTopic = (words) => typeof words === 'string' && thermal.test(words) && !oldFilm.test(words);

export function ownerRequestedCooling(account, { previousCut, direction, revisionDirection, note }) {
  const profile = [account.name, account.about, account.description, account.style, account.topic, account.niche]
    .filter(Boolean).join(' ');
  const pixelStyle = account.visualMode === 'pixel-score' ||
    /\bpixel[ -]?(?:art|cutaways?|machines?|animation)|\b8[ -]?bit\b/i.test(profile);
  const machines = /\b(?:cutaways?|machines?|mechanisms?|mechanical|hardware|engineering|electronics|chips?)\b/i;
  if (account.visualMode === 'illustrated' || !pixelStyle || !machines.test(profile)) return false;
  const gpu = /\bgpus?\b|\bgraphics (?:cards?|processors?|processing units?)\b/i;
  const cooling = /\b(?:coolers?|cooling|heat[ -]?(?:pipes?|sinks?)|thermal (?:path|paste|transfer|design)|air[ -]?cool(?:ed|er)|liquid[ -]?cooling)\b|\b(?:keeps?|stays?|remain\w*|runs?)\b[^.?!]{0,30}\bcool\b|\bcool(?:s|ed)? (?:down |off |the |a |my |this )+(?:gpu|graphics card)\b/i;
  const clean = (s) => String(s || '').replace(/https?:\/\/\S+/gi, ' ');
  const variant = clean(direction);
  const current = clean(previousCut ? revisionDirection : note);
  const conflictingDirection = /\b(?:watercolou?r|photoreal(?:istic)?|no cutaway|diagram only)\b|\b(?:skip|avoid|without|don['’]t show)\b[^.?!]{0,22}\b(?:heat pipe|cooling|cooler)\b/i;
  if (conflictingDirection.test(current + ' ' + variant)) return false;
  const sameTopic = (s) => s.split(/[.!?;\n]|\b(?:and|but) (?:for|one for|another for)\b/i)
    .some((part) => gpu.test(part) && cooling.test(part));
  if (previousCut) {
    if (/\bcpu\b/i.test(current) && !gpu.test(current)) return false;
    return sameTopic(current) || (previousCut.diagram === 'gpu-parallel-lanes' && cooling.test(current));
  }
  if (!variant) return sameTopic(current);
  if (!gpu.test(variant)) return !/\bcpus?\b|central processor/i.test(variant) && cooling.test(variant) && sameTopic(current);
  if (cooling.test(variant)) return true;
  // A generic “GPUs” route can take the more detailed topic from the owner's message.
  return !oldFilm.test(variant) && sameTopic(current);
}

function explanatoryCopy(words) {
  if (!onTopic(words)) return explanation;
  const transfer = /\b(?:pipes?|vapou?r|evaporat\w*|condens\w*|wick|heatsinks?|fins?)\b/i.test(words);
  const air = /\b(?:fans?|air|airflow)\b/i.test(words);
  return transfer && air ? words : words.trim() + ' ' + explanation;
}

export function coolingBrief(duration) {
  const { shots } = coolingTimeline({ duration });
  return [
    'The selected GPU cooling cutaway answers “What keeps a GPU cool?” Show what happens to heat, from a loaded hot die to the ambient air. The film uses an air cooler with a sealed copper heat pipe. The working liquid evaporates at the hot end, condenses at the fin stack, and returns through a wick. The fan drives air through the fins. Finish with the reassembled cooler carrying heat away. Do not invent temperatures or a cooling time.',
    'The previous GPU output supplies framing, pixel treatment and timing. Its cable car, display pixels and parallel arithmetic belong to another story. Write NEW title, caption, summary, narration and scene adaptations in the destination account’s voice. The current owner’s edit and sound preferences apply. Align the source beats with these actual physical shots (seconds).',
    JSON.stringify(shots.map(({ start, end, headline, detail }) => ({ start, end, headline, detail }))),
  ].join('\n');
}

// Keep model copy and account voice when they describe this cut. A model may otherwise
// identify the prior film correctly but copy its old story into the cooling export.
export function coolingCopy(result, schedule) {
  const scenes = result.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) return result;
  const sceneDuration = (s) => Math.max(4.5, Math.min(5.5, Number(s?.duration) || 5));
  const duration = schedule?.at(-1)?.end || scenes.reduce((total, s) => total + sceneDuration(s), 0);
  const { shots } = coolingTimeline({ duration });
  let cursor = 0;
  return {
    ...result,
    title: onTopic(result.title) ? result.title : question,
    caption: explanatoryCopy(result.caption),
    summary: explanatoryCopy(result.summary),
    scenes: scenes.map((scene, i) => {
      const start = schedule?.[i]?.start ?? cursor;
      const end = schedule?.[i]?.end ?? (start + sceneDuration(scene));
      cursor = end;
      const copy = [scene.headline, scene.detail, scene.narration, scene.role, scene.adaptation].join(' ');
      if (onTopic(copy)) return scene;
      const visible = shots.filter((s) => s.start < end && s.end > start);
      const overlap = (s) => Math.min(end, s.end) - Math.max(start, s.start);
      const main = visible.reduce((best, s) => overlap(s) > overlap(best) ? s : best, visible[0] || shots.at(-1));
      return {
        ...scene,
        headline: main.headline,
        detail: main.detail,
        narration: main.detail + '.',
        role: main.headline,
        adaptation: visible.map((s) => s.detail).join('. ') + '.',
        ...(scene.presentation ? { presentation: { ...scene.presentation, readouts: [] } } : {}),
      };
    }),
  };
}
