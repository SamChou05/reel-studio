const stop = new Set(
  'a an the of and in on for from try my our this that it fit make one new reel video clip short instagram tiktok youtube please agent account page style about like with what which share use add was is are to as at only into your their have its posts this take also has followed no something'.split(
    ' ',
  ),
);
const words = (s) =>
  new Set(
    String(s || '')
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, ' ')
      .match(/[a-z\d]+/g)
      ?.filter((w) => w.length > 2 && !stop.has(w))
      .map((w) => (w.length > 4 ? w.replace(/s$/, '') : w)) || [],
  );
const topics = [
  [
    'Travel stories',
    'Travel, place-based discoveries and stories from the road.',
    'travel hotel city cities destination tourist vacation itinerary hiking mountain',
  ],
  [
    'Space notes',
    'Short visual stories about astronomy and the universe.',
    'space planet saturn earth astronaut orbit nasa cosmic astronomy moon ring',
  ],
  [
    'Gaming shorts',
    'Character-driven stories for people who play video games.',
    'gaming gamer game console controller boss pixel arcade minecraft streamer',
  ],
  [
    'Gym stories',
    'Short stories about gym culture, lifting and training.',
    'fitness gym workout lifting protein squat blender weights training shaker',
  ],
  [
    'Kitchen stories',
    'Original shorts about food, ingredients and cooking.',
    'food kitchen cook cooking chef recipe pasta dinner fridge vegetable',
  ],
  [
    'Wildlife shorts',
    'Visual stories about animals and the natural world.',
    'wildlife animal forest pigeon cat dog bird nature squirrel ocean',
  ],
  [
    'Design notes',
    'Short stories about making and designing things.',
    'design architecture studio craft ceramics pottery furniture maker',
  ],
];
const library = topics.map(([name, about, terms]) => ({ name, about, terms: words(terms) }));
const proposedHandle = (value) =>
  String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '')
    .slice(0, 30);
const requestsNewProfile = (note) =>
  /\b(?:creat(?:e|ing)|start(?:ing)?|build(?:ing)?|suggest(?:ing)?|propos(?:e|ing)|(?:make|for))\s+(?:(?:an?|entirely|brand)\s+)*new\s+(?:instagram\s+)?(?:profile|account|page)\b/i.test(
    note || '',
  );
function tags(tokens) {
  return library.filter((t) => [...tokens].some((w) => t.terms.has(w)));
}
export function explicitAccount(note, accounts) {
  if (requestsNewProfile(note)) return null;
  const clean = String(note || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .toLowerCase();
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hits = accounts.filter((a) =>
    [a.name, a.handle]
      .filter(Boolean)
      .some((w) =>
        new RegExp('(?:^|[^a-z0-9_])@?' + escape(w.toLowerCase()) + '(?:$|[^a-z0-9_])', 'i').test(clean),
      ),
  );
  return hits.length === 1 ? hits[0] : null;
}
export function isAccountDirection(note, account) {
  const normalized = String(note || '')
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .trim();
  const names = [account?.handle, account?.name].filter(Boolean).map((s) => s.toLowerCase());
  const prefixes = [
    '',
    'for ',
    'use ',
    'to ',
    'for account ',
    'for my ',
    'use my ',
    'use the account ',
    'make it for ',
    'make this for ',
    'send it to ',
    'send that to ',
    'send this to ',
    'do this for ',
    'do it for ',
    'adapt it for ',
    'adapt this for ',
  ];
  return names.some((name) =>
    prefixes.some((prefix) => normalized === prefix + name || normalized === prefix + '@' + name),
  );
}
export function recommendationAccounts(accounts) {
  const real = accounts.filter((account) => account.id !== 'acct_example');
  return real.length ? real : accounts;
}

export function suggestionReply(note) {
  const reply = textReply(note);
  if (reply === 'yes') return 'yes';
  if (/^(?:yes,? )?use (?:that|the suggested|the recommended) (?:account|profile)$/.test(reply)) return 'use';
  if (/^(?:yes,? )?create (?:that|the suggested|the proposed) (?:profile|account)$/.test(reply))
    return 'create';
  return null;
}

function textReply(note) {
  return String(note || '')
    .toLowerCase()
    .trim()
    .replace(/[.!]+$/, '')
    .replace(/\s+/g, ' ');
}

export function suggestionInstruction(suggestion) {
  return suggestion.accountId
    ? 'Reply “use that account” to make the draft.'
    : 'Reply “create that profile” to add it to Reel Studio and make the draft.';
}

export function recommend(ref, analysis, accounts, candidate) {
  const wantsNew = requestsNewProfile(ref.note);
  if (wantsNew && candidate?.accountId) candidate = null;
  if (
    candidate &&
    typeof candidate.reason === 'string' &&
    candidate.reason.trim() &&
    (candidate.accountId === null || accounts.some((a) => a.id === candidate.accountId))
  ) {
    const a = accounts.find((a) => a.id === candidate.accountId);
    if (
      a ||
      (typeof candidate.name === 'string' &&
        typeof candidate.about === 'string' &&
        candidate.about.trim() &&
        candidate.name.trim())
    ) {
      return {
        accountId: a?.id || null,
        name: (a?.name || candidate.name).slice(0, 100),
        handle: a?.handle || proposedHandle(candidate.handle || candidate.name),
        about: (a?.about || candidate.about).slice(0, 1000),
        platform:
          a?.platform ||
          (['instagram', 'tiktok', 'youtube'].includes(candidate.platform)
            ? candidate.platform
            : 'instagram'),
        tone: String(a?.tone || candidate.tone || '').slice(0, 300),
        reason: candidate.reason.slice(0, 500),
      };
    }
  }
  const tokens = words(
    [ref.note, analysis?.summary, ...(Array.isArray(analysis?.keywords) ? analysis.keywords : [])].join(' '),
  );
  const refTags = tags(tokens);
  const candidates = accounts
    .map((a) => {
      const all = words([a.name, a.handle, a.about].join(' ')),
        common = [...tokens].filter((w) => all.has(w)),
        categories = tags(all).filter((g) => refTags.includes(g));
      return {
        a,
        score: common.length + 2 * categories.length,
        why: common.slice(0, 3).join(', ') || categories[0]?.name,
      };
    })
    .sort((a, b) => b.score - a.score);
  const best = wantsNew ? null : candidates[0];
  if (best?.score > 0 && (candidates.length === 1 || best.score > candidates[1].score))
    return {
      accountId: best.a.id,
      handle: best.a.handle || '',
      name: best.a.name,
      about: best.a.about,
      tone: best.a.tone,
      platform: best.a.platform,
      reason: 'The reference and this profile both cover ' + best.why + '.',
    };
  const tag = refTags[0],
    subject = [...tokens].slice(0, 3).join(' ');
  const name =
    tag?.name || (subject ? subject[0].toUpperCase() + subject.slice(1) + ' shorts' : 'New video series');
  return {
    accountId: null,
    name,
    handle: proposedHandle(name),
    about:
      tag?.about ||
      (subject
        ? 'Original shorts about ' + subject + '.'
        : 'Describe the audience and topic for this new series.'),
    platform: 'instagram',
    tone: '',
    reason: wantsNew
      ? 'Review the new account profile before rendering.'
      : accounts.length
        ? 'No existing account is a clear fit. Review this new profile or choose an existing account.'
        : 'Your workspace has no account profiles yet. Review this first profile before rendering.',
  };
}
