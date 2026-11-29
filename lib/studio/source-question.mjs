import { publicInspection } from './inspection.mjs';

export function sourceQuestion(note) {
  const question = note
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[?!.]+$/, '')
    .trim();
  if (
    /[?!.]\s+\S|\b(?:and|then) (?:make|edit|post|publish|create|add|apply|use|change|replace)\b/.test(
      question,
    )
  )
    return null;
  if (
    /^(?:why (?:couldn't|can't|could not|can not|cannot|didn't|did not) (?:you|it)|(?:can|could|did) you) (?:see|inspect|read|access|watch|view|open)\b/.test(
      question,
    )
  )
    return 'access';
  const content = question
    .replace(/^(?:can|could) you (?:explain|tell me) /, '')
    .replace(/\b(?:the|that|this) (?:reel|video|clip|reference)('s)?\b/g, (_, possessive) =>
      possessive ? 'its' : 'it',
    )
    .replace(/\b(?:this|that)\b/g, 'it')
    .replace(/ (?:in|on|of) it$/, '');
  if (/^(?:what makes it work|why does it work|why it works)(?: so well)?$/.test(content)) return 'format';
  if (
    /^(?:what(?: is|'s) (?:the|its) visual style(?: like)?|how (?:is|was) it (?:shot|framed)|how would you describe (?:the|its) visual style)$/.test(
      content,
    )
  )
    return 'visual';
  if (
    /^(?:how (?:does it tell|it tells) (?:the|its|a) story|how is (?:its|the) story told|what(?: is|'s) (?:the|its) storytelling (?:style|approach))$/.test(
      content,
    )
  )
    return 'story';
  if (
    /^(?:what(?: is|'s) (?:the|its) (?:audio style|music style|soundtrack|sound design|audio|music)(?: like)?|what (?:kind|style) of (?:audio|music) (?:does it use|is (?:it|playing))|how (?:does (?:the|its) (?:audio|music|soundtrack) sound|would you describe (?:its|the) (?:audio|music|soundtrack)))$/.test(
      content,
    )
  )
    return 'audio';
  return null;
}

const scope = {
  media:
    'I could inspect sampled video frames. Open the reference to see the timeline and audio availability.',
  cover:
    'I could inspect its cover image only. The post did not expose playable video to this runner. Send the clip or a screen recording for its cuts and timing.',
  metadata:
    'I could read its post metadata, but could not inspect the video itself. Send the clip or a screen recording.',
  'link-preview':
    'I could read the public preview only. Send the clip or a screen recording for the visual sequence.',
  brief:
    'I could work from your written instructions only. The shared link did not provide playable video to this runner.',
  unavailable:
    'The shared link did not provide playable video to this runner. Share the clip, a screen recording, or a description of its cuts and timing.',
};
function shortAnswer(parts) {
  const answer = [...new Set(parts.filter(Boolean))]
    .map((part) => (/[.!?…]$/.test(part) ? part : part + '.'))
    .join(' ');
  if (answer.length <= 560) return answer;
  const excerpt = answer.slice(0, 559);
  const sentence = excerpt.search(/[.!?](?=[^.!?]*$)/);
  return sentence >= 200 ? excerpt.slice(0, sentence + 1) : excerpt.replace(/\s+\S*$/, '') + '…';
}

export function sourceAnswer(kind, reference) {
  const seen = publicInspection(reference?.analysis);
  if (!seen)
    return reference?.status === 'received'
      ? 'I have the reference and your directions. I have not finished inspecting it yet.'
      : 'I have no recorded source inspection for this reference yet.';
  if (kind === 'audio' && seen.mode !== 'media')
    return 'I could not verify audio from this reference. Send the clip with sound so I can check the track.';
  if (kind === 'visual' && seen.mode === 'cover' && seen.summary)
    return shortAnswer([
      'I could inspect its cover image only.',
      seen.summary.replace(/^Public cover image only:\s*/i, ''),
    ]);
  if (kind === 'access' || seen.mode !== 'media') return scope[seen.mode] || scope.unavailable;
  if (kind === 'visual') return shortAnswer([seen.summary, seen.framing, seen.palette]) || scope.media;
  if (kind === 'audio') return shortAnswer([seen.audioDescription || seen.audioStatus]);
  if (kind === 'story')
    return (
      shortAnswer([
        seen.storyPrinciple || seen.opening,
        seen.beats?.at(-1)?.visual || seen.pacing || seen.summary,
      ]) || scope.media
    );
  return shortAnswer([seen.storyPrinciple || seen.summary, seen.opening || seen.pacing]) || scope.media;
}
