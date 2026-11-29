// A separate version is requested by an explicit delimiter such as "and one for".
// A combined topic like "compare GPUs and CPUs" stays one video.
export function explicitVariants(note) {
  for (const line of String(note || '').split('\n')) {
    const parts = line
      .replace(/[.!?]+$/, '')
      .split(
        /\s+(?:and|plus)\s+(?:another|one|(?:a|one)\s+(?:separate\s+)?(?:video|version|draft|reel))\s+(?:for|about|on|covering)\s+/i,
      );
    if (parts.length < 2) continue;
    const first = parts.shift().match(/\b(?:for|about|on|covering)\s+(.+)$/i)?.[1];
    if (!first) continue;
    const result = [first, ...parts].map((subject) =>
      subject
        .replace(/\s+(?:as well|too|please)[.!?]*$/i, '')
        .trim()
        .slice(0, 200),
    );
    if (result.every(Boolean) && result.length <= 8)
      return [
        ...new Set(
          result.map((subject) =>
            subject.replace(
              /\b(?:gpus?|cpus?)\b/gi,
              (value) => value.slice(0, 3).toUpperCase() + (value.length === 4 ? 's' : ''),
            ),
          ),
        ),
      ];
  }
  return [];
}

export function requestedVariants(note, models) {
  const explicit = explicitVariants(note);
  if (explicit.length > 1) return explicit;
  if (
    !/\b(?:each|separate|versions|variants|one for|another for|one about|videos|drafts|reels)\b/i.test(
      note || '',
    )
  )
    return [];
  const distinct = [
    ...new Set(
      (Array.isArray(models) ? models : [])
        .map((item) => (typeof item?.direction === 'string' ? item.direction.trim().slice(0, 450) : ''))
        .filter(Boolean),
    ),
  ];
  return distinct.length > 1 && distinct.length <= 8 ? distinct : [];
}
