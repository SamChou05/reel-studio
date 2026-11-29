// Reference beats and the simulation's cuts may have different boundaries. Use the
// most visible shot for short copy and all overlapping shots for the source mapping.
export function fitShotCopy(scenes, schedule, timeline, accepts) {
  const sceneDuration = (s) => Math.max(4.5, Math.min(5.5, Number(s?.duration) || 5));
  const duration = schedule?.at(-1)?.end || scenes.reduce((total, s) => total + sceneDuration(s), 0);
  const { shots } = timeline({ duration });
  let cursor = 0;
  return scenes.map((scene, i) => {
    const start = schedule?.[i]?.start ?? cursor;
    const end = schedule?.[i]?.end ?? (start + sceneDuration(scene));
    cursor = end;
    const copy = [scene.headline, scene.detail, scene.narration, scene.role, scene.adaptation].join(' ');
    if (accepts(copy)) return scene;
    const visible = shots.filter((s) => s.start < end && s.end > start);
    const overlap = (s) => Math.min(end, s.end) - Math.max(start, s.start);
    const main = visible.reduce((best, s) => overlap(s) > overlap(best) ? s : best, visible[0] || shots.at(-1));
    return {
      ...scene, headline: main.headline, detail: main.detail,
      narration: main.detail.replace(/[.!?]?$/, '.'), role: main.headline,
      adaptation: visible.map((s) => s.detail.replace(/[.!?]?$/, '.')).join(' '),
      ...(scene.presentation ? { presentation: { ...scene.presentation, readouts: [] } } : {}),
    };
  });
}
