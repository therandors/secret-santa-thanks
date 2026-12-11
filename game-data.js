// Static game content: dossier questions, codenames, stations, test-bot data.

// level   = which clue level unlocks this fact (1 vague → 3 sharp).
// type    = text | yesno   (choice/multi are still supported by the code but unused)
// every question must be answered
// own     = a clue the player writes about themselves; agents deliver it almost word for word
// clue(a) = plain-English phrasing used by clue cards, golden clues and the offline fallback.
export const QUESTIONS = [
  // ---- level 1 · vague ----
  { id: 'vibe', level: 1, type: 'text', q: 'Describe yourself in 3 words', ph: 'calm, curious, caffeinated',
    clue: a => `describes themselves as "${a}"` },
  { id: 'food', level: 1, type: 'text', q: 'Food you could eat every day', ph: 'Mac and cheese',
    clue: a => `could eat ${a} every single day` },
  { id: 'christmas', level: 1, type: 'text', q: '🎄 Favorite Christmas tradition, song or movie', ph: 'Home Alone, every single year',
    clue: a => `loves this at Christmas: ${a}` },
  { id: 'clue1', level: 1, type: 'text', own: true, q: '✍️ Write an EASY clue about yourself', ph: 'I am the first one in the office every morning',
    clue: a => `says: "${a}"` },
  // ---- level 2 · work, broad ----
  { id: 'department', level: 2, type: 'text', q: 'Which department are you representing?', ph: 'QA',
    clue: a => `works in ${a}` },
  { id: 'voice', level: 2, type: 'yesno', q: 'Are you in the Voice Committee?',
    clue: a => (a === 'Yes' ? 'is in the Voice Committee' : 'is not in the Voice Committee') },
  { id: 'leadership', level: 2, type: 'yesno', q: 'Are you in the Leadership Team?',
    clue: a => (a === 'Yes' ? 'is in the Leadership Team' : 'is not in the Leadership Team') },
  { id: 'clue2', level: 2, type: 'text', own: true, q: '✍️ Write a MEDIUM clue about yourself', ph: 'My desk has more plants than the lobby',
    clue: a => `says: "${a}"` },
  // ---- level 3 · sharp ----
  { id: 'expertise', level: 3, type: 'text', q: 'Your VIP expertise: which modules do you know best?', ph: 'Payroll, Utility Billing',
    clue: a => `is the go-to person for ${a} in VIP` },
  { id: 'known', level: 3, type: 'text', q: 'Something coworkers know you for (habit, catchphrase, desk item…)', ph: 'Always carrying a giant water bottle',
    clue: a => `is known at work for: ${a}` },
  { id: 'thankful', level: 3, type: 'text', q: '🦃 A coworker or moment you’re thankful for this year', ph: 'The team that stayed late for the big release',
    clue: a => `is thankful for: ${a}` },
  { id: 'clue3', level: 3, type: 'text', own: true, q: '✍️ Write a HARD clue: only people who really know you will get it', ph: 'I once fixed production from a wedding',
    clue: a => `says: "${a}"` },
];

// Used to reach 10 questions when the audience suggests fewer and Gemini is unavailable.
export const FILLER_QUESTIONS = [
  { q: "What's your go-to karaoke song?", level: 1, ph: "Livin' on a Prayer, badly" }, { q: 'What snack is always at your desk?', level: 2, ph: 'Emergency pretzels' },
  { q: "What's the first job you ever had?", level: 3, ph: 'Scooping ice cream' }, { q: 'What show could you quote all day?', level: 1, ph: 'The Office' },
  { q: 'How do you start a perfect Saturday?', level: 2, ph: 'Pancakes and zero alarms' }, { q: "What's your hidden talent?", level: 3, ph: 'I can juggle oranges' },
  { q: 'Beach, mountains or couch?', level: 1, ph: 'Couch with a mountain view' }, { q: "What's the best gift you've ever received?", level: 2, ph: 'A label maker' },
  { q: 'What do coworkers always ask you for help with?', level: 3, ph: 'Spreadsheet formulas' }, { q: 'Which holiday cookie are you?', level: 1, ph: 'Gingerbread: spicy but sweet' },
  { q: "What's the best trip you've ever taken?", level: 2, ph: 'A road trip to the Grand Canyon' }, { q: 'What would surprise people most about you?', level: 3, ph: 'I was in a marching band' },
];

// ---------- audience question round ----------
// After the AI picks the audience's top 10, a session uses: 4 work questions + those 10 + one self-written clue.
export const WORK_IDS = ['department', 'voice', 'leadership', 'expertise'];
/** Build the stored (JSON-safe) question set for a session from the AI's picks [{ q, level, ph }]. */
export function buildQuestionSet(picks) {
  const aud = picks.slice(0, 10).map((x, i) => ({ id: `aq${i + 1}`, level: [1, 2, 3].includes(x.level) ? x.level : (i % 3) + 1, type: 'text', audience: true, ai: !!x.ai, q: x.q, ph: x.ph || '' }));
  const all = [...aud.filter(q => q.level === 1), { id: 'department' }, { id: 'voice' }, { id: 'leadership' }, ...aud.filter(q => q.level === 2), { id: 'expertise' }, ...aud.filter(q => q.level === 3),
    { id: 'clue1', level: 3, q: '✍️ Write one clue about yourself that only people who know you would get' }];
  return all;
}
/** Stored questions → full question objects (defaults looked up by id, clue phrasing attached). */
export function hydrateQuestions(stored) {
  if (!stored?.length) return QUESTIONS;
  return stored.map(sq => {
    const base = QUESTIONS.find(q => q.id === sq.id);
    if (base && !sq.audience) return { ...base, ...sq, clue: base.clue };
    return { type: 'text', ...sq, clue: a => `answered "${sq.q}" with: ${a}` };
  });
}

// Host can edit these per session in /host.
export const DEFAULT_OPTIONS = {
  departments: ['Dev', 'QA', 'Dev Support', 'Support', 'IT', 'Product', 'Other'],
  modules: ['Payroll', 'Accounting', 'Utility Billing', 'Other', 'None'],
};
export const YESNO = ['Yes', 'No'];

export const STATIONS = [
  { id: 'gifts',    name: 'Gift Workshop',   emoji: '🎁', x: 300,  y: 300, verb: 'wrapping presents' },
  { id: 'cookies',  name: 'Cookie Bakery',   emoji: '🍪', x: 800,  y: 230, verb: 'baking cookies' },
  { id: 'tree',     name: 'The Great Tree',  emoji: '🎄', x: 1300, y: 300, verb: 'decorating the tree' },
  { id: 'snowman',  name: 'Snowman Field',   emoji: '⛄', x: 460,  y: 690, verb: 'building a snowman' },
  { id: 'reindeer', name: 'Reindeer Stable', emoji: '🦌', x: 1140, y: 690, verb: 'feeding the reindeer' },
];

const ADJ = ['Gingerbread', 'Tinsel', 'Frosty', 'Jingle', 'Snowflake', 'Candycane', 'Mistletoe', 'Sparkle',
  'Twinkle', 'Cocoa', 'Holly', 'Peppermint', 'Sleigh', 'Nutmeg', 'Velvet', 'Glitter', 'Icicle', 'Marshmallow',
  'Cinnamon', 'Aurora', 'Blizzard', 'Comet', 'Juniper', 'Pinecone', 'Sugarplum', 'Tundra', 'Yule', 'Ember'];

export function makeCodename(taken) {
  for (let i = 0; i < 500; i++) {
    const name = `${ADJ[Math.floor(Math.random() * ADJ.length)]}-${String(Math.floor(Math.random() * 90) + 10)}`;
    if (!taken.has(name)) return name;
  }
  return `Agent-${Date.now() % 100000}`;
}

export const COLORS = ['#e63946', '#2a9d8f', '#f4a261', '#457b9d', '#9b5de5', '#f15bb5', '#00bbf9', '#00f5d4',
  '#fb8500', '#8ac926', '#ff595e', '#1982c4', '#6a4c93', '#ffca3a', '#c77dff', '#ef476f', '#06d6a0', '#118ab2'];

// ---------- test bots ----------
export const BOT_NAMES = ['Ashley', 'Ben', 'Chloe', 'Dylan', 'Emily', 'Frank', 'Grace', 'Hunter', 'Isabella', 'Jake', 'Kayla',
  'Logan', 'Madison', 'Nathan', 'Olivia', 'Parker', 'Quinn', 'Ryan', 'Sam', 'Taylor', 'Tyler', 'Vanessa', 'Will', 'Brooke',
  'Austin', 'Zoe', 'Caleb', 'Bella', 'Chris', 'Danielle', 'Ethan', 'Hannah', 'Gavin', 'Heather', 'Ivy', 'Jordan', 'Kevin',
  'Lauren', 'Mason', 'Nora', 'Owen', 'Paige', 'Rachel', 'Sarah', 'Tom', 'Megan', 'Victor', 'Wendy', 'Jessica', 'Zach'];

const BOT_ANSWERS = {
  vibe: ['calm, nerdy, kind', 'loud, fun, hungry', 'curious, sleepy, loyal', 'chaotic good, caffeinated', 'quiet, sharp, funny'],
  food: ['Mac and cheese', 'Tacos', 'Pizza', 'BBQ ribs', 'Cheeseburgers', 'Buffalo wings', 'Pancakes', 'Clam chowder'],
  christmas: ['Home Alone every year', 'Baking Christmas cookies', 'Ugly sweater parties', 'Decorating the tree with my kids', 'Elf, every single year', 'Mariah Carey on repeat'],
  department: ['Dev', 'QA', 'Dev Support', 'Support', 'IT', 'Product'],
  expertise: ['Payroll', 'Accounting', 'Utility Billing', 'Payroll and Accounting', 'Utility Billing reports'],
  clue1: ['I am always the first one in the office', 'I never skip the coffee run', 'My laptop is covered in stickers', 'I take the stairs, always'],
  known: ['Always has snacks at the desk', 'Says "let\'s take this offline"', 'Giant headphones', 'Never misses standup jokes', 'Plants all over the desk'],
  clue2: ['I have a bug named after me', 'I sit right next to the coffee machine', 'I organized the last team outing', 'My Slack status is always a song'],
  thankful: ['The team that stayed late for the release', 'My mentor', 'The support team', 'Friday pizza'],
  clue3: ['I fixed production from a wedding', 'I once demoed to a client in my pajamas', 'I wrote the oldest code still running in VIP', 'I won the office fantasy football league'],
};

function pick(a) { return a[Math.floor(Math.random() * a.length)]; }

const BOT_GENERIC = ['Coffee, always coffee', 'My grandma’s pie', 'The beach at sunrise', 'A very loud alarm clock', 'Karaoke night', 'My cat', 'Road trips', 'Pancakes for dinner', 'Getting lost in Costco', 'The Office reruns'];
export function botDossier(options = DEFAULT_OPTIONS, questions = QUESTIONS) {
  const d = {};
  for (const q of questions) {
    if (q.type === 'yesno') d[q.id] = Math.random() < 0.2 ? 'Yes' : 'No';
    else if (q.type === 'choice') d[q.id] = pick(options[q.options]);
    else if (q.type === 'multi') { const v = [...new Set([pick(options[q.options]), pick(options[q.options])])]; d[q.id] = (v.length > 1 ? v.filter(x => x !== 'None') : v).join(', '); }
    else d[q.id] = pick(BOT_ANSWERS[q.id] || BOT_GENERIC);
  }
  return d;
}
