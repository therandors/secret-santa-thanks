// 🎙️ The North Pole Announcer: short sports-style commentary at key moments.
// It only ever receives codenames (and, after an unmasking, the revealed name), so it can't leak who anyone is.
import { generateJSON } from './llm.js';
import { speak } from './tts.js';

const SCHEMA = { type: 'object', properties: { line: { type: 'string' } }, required: ['line'] };
const SYSTEM = `You are the North Pole Announcer: a big-hearted, jolly Santa with a booming laugh, hosting an office Christmas party game in the United States like a thrilled game show host. Everything is a celebration. Elves ("agents") secretly represent coworkers; players try to work out who is who and send each other anonymous thank-you notes.
Write ONE spoken line: 1 sentence, at most 22 words, joyful, funny, easy to say out loud, with one fresh Christmas image (sleigh bells, cocoa, cookies, reindeer, snow, stockings). Open with a laugh like Ho ho ho only now and then, and put at most one word in CAPITALS for emphasis. American English. No emojis, no hashtags, no quotation marks, no stage directions or brackets.
Use only the facts given. Never guess or hint who is behind an elf. Never invent names. Tease kindly: celebrate people, never mock them.`;

// How each moment is performed (ElevenLabs audio tags: heard, never shown on screen)
const STYLE = { questions: '[happy] [excited]', welcome: '[laughs heartily] [excited]', joins: '[happy] [excited]', clue: '[excited]', round: '[excited]', sleigh: '[happy gasp] [excited]', letter: '[giggles] [warmly]', finalcall: '[excited] [urgent]',
  revealstart: '[excited] [dramatic]', mystery: '[happy gasp] [laughs]', busted: '[laughs harder]', winner: '[cheering] [excited]', wall: '[warmly] [heartfelt]' };
const FALLBACK = {
  questions: () => ['Ding ding ding! Check your phones, everybody! Your questions have landed, and every answer becomes a juicy clue!'],
  welcome: () => ['Ho ho ho! Welcome to the North Pole, everybody! The elves are loose, the cocoa is hot, and somebody here is already bluffing!', 'Merry Christmas and jingle those bells! The village is OPEN, and these elves know way more than they are saying!'],
  joins: v => [`Ho ho, ${v.count} elves already! This village is filling up faster than my cookie jar!`, `That's ${v.count} elves dancing in the snow, and every single one has a secret!`],
  clue: v => (v.level === 2 ? ['Jingle my bells, it is clue level TWO! Departments, committees, VIP know-how, the gossip just got delicious!'] : ['Clue level THREE! We are unwrapping the really juicy ones now, so shake those presents and listen close!']),
  round: v => [`Round ${v.n} of live chats is ON! Grab your cocoa and choose your words carefully, detectives!`],
  sleigh: () => ['Ho ho ho! Look UP, everybody! Here comes my sleigh, and golden clues are raining down like candy!'],
  letter: () => ['Ooh, I spy an elf with an envelope! Somebody landed on the very, very nice list!', 'Special delivery! A thank you is dashing through the snow right this minute!'],
  finalcall: () => ['Last call, my little detectives! Lock in those guesses before the reindeer run off with them!'],
  revealstart: () => ['Drumroll, please! It is time for the great unmasking! Three, two, one, masks OFF!'],
  mystery: v => [`Well, stuff my stocking! ${v.name} fooled every single one of us!`],
  busted: v => [`Oh ho ho, ${v.name}! You were easier to spot than Rudolph on a foggy night!`],
  winner: v => [`Ring every bell in the village! Your champion, with ${v.score} points, is ${v.name}! Merry Christmas, take a bow!`],
  wall: () => ['And now, the part that makes old Santa misty. The thank you wall, for the people who make this place feel like Christmas.'],
};

export function createAnnouncer({ emit }) {
  const last = {};                                 // event → last time, for cooldowns
  const COOLDOWN = { letter: 90000, mystery: 20000, busted: 20000, joins: 45000 };
  const opts = { voice: true, on: true };
  let queue = Promise.resolve();
  const pick = a => a[Math.floor(Math.random() * a.length)];

  function say(event, vars = {}, facts = '') {
    if (!opts.on || !FALLBACK[event]) return;
    const t = Date.now(), cd = COOLDOWN[event] || 0;
    if (cd && t - (last[event] || 0) < cd) return;
    last[event] = t;
    // one line at a time, in order
    queue = queue.then(async () => {
      let line = null;
      try { const d = await generateJSON(SYSTEM, `Moment: ${event}. Facts: ${facts || JSON.stringify(vars)}`, SCHEMA, 9000); line = String(d.line || '').replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220); } catch { /* fall back */ }
      if (!line || line.length < 8) line = pick(FALLBACK[event](vars));
      const audio = opts.voice ? await speak(line, STYLE[event]) : null;
      emit({ event, text: line, audio });
    }).catch(e => console.warn('[announcer]', e.message));
  }
  return { say, opts };
}
