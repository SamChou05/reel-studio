export const trainingTitle = 'Can AI catch a star?';

export function isTrainingAccount(account) {
  const topic = [account?.name, account?.about, account?.topic, account?.niche].filter(Boolean).join(' ');
  return /\b(?:AI|ML|machine[ -]learning|artificial intelligence|neural networks?|model training)\b/i.test(topic);
}

export function ownerRequestedTraining(account, { direction, revisionDirection, note, previousCut }) {
  if (!isTrainingAccount(account)) return false;
  const profile = [account.name, account.about, account.style].filter(Boolean).join(' ');
  if (account.visualMode !== 'pixel-score' && !/\bpixels?\b|\barcade\b|8[ -]?bit/i.test(profile)) return false;
  const training = /\b(?:training (?:an? |the )?(?:AI|model|rover)|train(?:ed|ing)? (?:an? |the )?(?:AI|model|rover)|(?:model|AI) (?:is |gets |was )?train(?:ing|ed)|(?:model|AI) learns?\b|supervised learning|labeled (?:training )?examples?|labelled (?:training )?examples?)\b/i;
  const rover = /\b(?:rover|stars?|landing)\b/i;
  const ownerNote = String(previousCut ? revisionDirection || '' : note || '').replace(/https?:\/\/\S+/gi, ' ');
  const variant = String(direction || '');
  if (previousCut) return training.test(ownerNote) || (rover.test(ownerNote) && /\b(?:train|predict|learn)\w*/i.test(ownerNote));
  if (variant && !training.test(variant) && !rover.test(variant) && !/^(?:AI|ML|machine learning)[.!]?$/i.test(variant.trim())) return false;
  return training.test(variant) || training.test(ownerNote) || (rover.test(ownerNote) && /\b(?:train|predict|learn)\w*/i.test(ownerNote));
}
