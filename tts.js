// 🎙️ ElevenLabs text-to-speech for the announcer: expressive delivery, a choosable voice,
// and an on-disk cache so every line is paid for only once.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const KEY = process.env.ELEVENLABS_API_KEY || '';
const BASE = (process.env.ELEVENLABS_BASE || 'https://api.elevenlabs.io').replace(/\/+$/, '');   // override only for tests
const MODEL = process.env.ELEVENLABS_MODEL || 'eleven_v4';
const SAFE_MODEL = 'eleven_multilingual_v2';
const LIVELY = { stability: 0.35, similarity_boost: 0.75, style: 0.4, use_speaker_boost: true, speed: 1.05 };
// Tried in order. The first that works is remembered, so one unsupported option never silences the announcer.
const MODES = [{ model: MODEL, settings: LIVELY }, { model: MODEL, settings: null }, ...(MODEL === SAFE_MODEL ? [] : [{ model: SAFE_MODEL, settings: LIVELY }])];
let mode = 0;

let dir = null, voiceFile = null;
let voice = process.env.ELEVENLABS_VOICE_ID ? { id: process.env.ELEVENLABS_VOICE_ID, name: 'from server settings' } : null;
let finding = null;
const inflight = new Map();

export const ttsStats = { enabled: !!KEY, model: MODEL, voice: voice?.name || '(auto)', calls: 0, chars: 0, cached: 0, failed: 0, lastError: null };

export function initTTS(dataDir) {
  dir = path.join(dataDir, 'audio'); fs.mkdirSync(dir, { recursive: true });
  voiceFile = path.join(dataDir, 'voice.json');
  try { const v = JSON.parse(fs.readFileSync(voiceFile, 'utf8')); if (v.id) { voice = v; ttsStats.voice = v.name; } } catch { /* none chosen yet */ }
}
export const audioPath = name => (/^[a-f0-9]{20}\.mp3$/.test(name) ? path.join(dir, name) : null);

async function api(pathname, { method = 'GET', body, timeout = 20000 } = {}) {
  const r = await fetch(BASE + pathname, { method, headers: { 'xi-api-key': KEY, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  if (!r.ok) { const e = new Error(`${r.status} ${(await r.text()).slice(0, 200)}`); e.status = r.status; throw e; }
  return r;
}
const brief = v => ({ id: v.voice_id, name: v.name, preview: v.preview_url || null, owner: v.public_owner_id || null, rate: v.rate ?? 1,
  about: [v.description, v.descriptive, v.age, v.gender, v.accent, ...Object.values(v.labels || {})].filter(Boolean).join(' · ').slice(0, 180) });

// ------------------------------------------------------------------ choosing a voice
const FESTIVE = /santa|christmas|jolly|festive|elf\b|holiday/i, LIVELY_WORDS = /energetic|excited|cheerful|hype|announcer|playful|warm|upbeat/i;
export async function myVoices() {
  const { voices = [] } = await (await api('/v2/voices?page_size=100')).json();
  const score = v => (FESTIVE.test(v.name + v.about) ? 2 : 0) + (LIVELY_WORDS.test(v.about) ? 1 : 0);
  return voices.map(brief).sort((a, b) => score(b) - score(a));
}
export async function searchLibrary(text) {
  const q = new URLSearchParams({ search: String(text || 'santa').slice(0, 60), language: 'en', page_size: '12', sort: 'usage_character_count_1y' });
  return ((await (await api('/v1/shared-voices?' + q)).json()).voices || []).map(brief);
}
/** Use a voice. Library voices (with an owner) are added to the account first. */
export async function chooseVoice({ id, name, owner }) {
  if (![id, owner || 'x'].every(x => /^[\w-]{1,80}$/.test(String(x)))) throw new Error('Unknown voice');
  name = String(name || 'Announcer').slice(0, 80);
  if (owner) id = (await (await api(`/v1/voices/add/${owner}/${id}`, { method: 'POST', body: { new_name: name } })).json()).voice_id;
  setVoice({ id, name });
}
function setVoice(v) { voice = v; ttsStats.voice = v.name; ttsStats.lastError = null; if (voiceFile) fs.writeFileSync(voiceFile, JSON.stringify(v)); }

export const SANTA = 'A warm, booming, jolly Santa Claus in his sixties with an American accent. Big-hearted and full of belly laughs, he hosts a Christmas party like a thrilled game show announcer: energetic, joyful, playful and celebratory. Clear, studio-quality audio.';
const SAMPLE = "[laughs heartily] Ho ho ho! Merry Christmas, everybody, and welcome to the North Pole! [excited] The elves are on the loose, the cocoa is hot, and somebody in this room has a SECRET! Let's get this party started!";
/** Generate previews of a brand-new voice from a description → [{ gid, url }] */
export async function designVoice(description) {
  const d = String(description || SANTA).trim().slice(0, 900);
  if (d.length < 20) throw new Error('Describe the voice in a full sentence');
  const ask = extra => api('/v1/text-to-voice/design', { method: 'POST', timeout: 90000, body: { voice_description: d, ...extra } });
  let r;
  try { r = await ask({ model_id: 'eleven_ttv_v3', text: SAMPLE }); } catch (e) { if (![400, 422].includes(e.status)) throw e; r = await ask({ text: plain(SAMPLE) }); }
  return ((await r.json()).previews || []).map(p => ({ gid: p.generated_voice_id, url: store('design|' + p.generated_voice_id, Buffer.from(p.audio_base_64, 'base64')) }));
}
export async function saveDesign(gid, description) {
  const name = 'Jolly North Pole Announcer';
  const v = await (await api('/v1/text-to-voice', { method: 'POST', timeout: 60000, body: { voice_name: name, voice_description: String(description || SANTA).trim().slice(0, 900), generated_voice_id: String(gid) } })).json();
  setVoice({ id: v.voice_id, name });
}
async function currentVoice() {
  if (voice) return voice;
  finding ??= myVoices().then(l => { if (!l.length) throw new Error('no voices on this ElevenLabs account'); voice = { id: l[0].id, name: `${l[0].name} (picked automatically)` }; ttsStats.voice = voice.name; return voice; }).finally(() => { finding = null; });
  return finding;
}

// ------------------------------------------------------------------ speaking
const fileFor = key => crypto.createHash('sha1').update(key).digest('hex').slice(0, 20) + '.mp3';
function store(key, buf) { const n = fileFor(key); fs.writeFileSync(path.join(dir, n), buf); return `/audio/${n}`; }
const plain = t => t.replace(/\[[^\]]*\]\s*/g, '').replace(/\s+/g, ' ').trim();

/** Speak `text` → '/audio/<hash>.mp3', or null when voice is off or fails (the caption still shows).
 *  `style` is an acting direction such as '[laughs] [excited]': performed by v4, never shown or read out. */
export async function speak(text, style = '') {
  if (!KEY || !dir) return null;
  text = plain(String(text).replace(/[\u{1F000}-\u{1FFFF}☀-➿️]/gu, '')).slice(0, 600);
  if (!text) return null;
  const k = style + text;
  if (!inflight.has(k)) inflight.set(k, render(text, style).finally(() => inflight.delete(k)));
  return inflight.get(k);
}
async function render(text, style) {
  try {
    const v = await currentVoice(); let tries = 0;
    for (;;) {
      const at = mode, m = MODES[at], tags = /^eleven_v[3-9]/.test(m.model), said = tags && style ? `${style} ${text}` : text;
      const key = JSON.stringify([m, v.id, said]), name = fileFor(key);
      if (fs.existsSync(path.join(dir, name))) { ttsStats.cached++; return `/audio/${name}`; }
      try {
        const r = await api(`/v1/text-to-speech/${v.id}?output_format=mp3_44100_128`, { method: 'POST', body: { text: said, model_id: m.model, ...(m.settings ? { voice_settings: m.settings } : {}) } });
        const url = store(key, Buffer.from(await r.arrayBuffer()));
        ttsStats.calls++; ttsStats.chars += said.length; ttsStats.model = m.model;
        return url;
      } catch (e) {
        if ((!e.status || e.status === 429 || e.status >= 500) && tries++ < 2) { await new Promise(r => setTimeout(r, 1200 * tries)); continue; }   // busy or a network blip: try again
        if (![400, 422].includes(e.status) || at >= MODES.length - 1) throw e;
        if (mode === at) { mode = at + 1; console.warn('[tts] option not accepted, trying a simpler one:', e.message); }
      }
    }
  } catch (e) {
    ttsStats.failed++; ttsStats.lastError = `${new Date().toISOString().slice(11, 19)} ${e.message}`.slice(0, 220);
    console.warn('[tts]', ttsStats.lastError);
    return null;
  }
}
