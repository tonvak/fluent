import { speech, hasKey } from './api.js';
import { settings } from './store.js';
import { strip } from './text.js';
import * as idb from './idb.js';

const MAX_CLIPS = 400;
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';

const player = new Audio();
const urls = new Map();
const pending = new Map();
let unlocked = false, turn = 0;

// iOS only lets an element play after an async fetch if it was first started inside a tap.
export function unlockAudio() {
  if (unlocked) return;
  unlocked = true;
  player.src = SILENCE;
  player.play().catch(() => { unlocked = false; });
}

async function fetchClip(key, model, voice, text) {
  const cached = await idb.get('audio', key).catch(() => null);
  if (cached) return new Blob([cached.bytes], { type: cached.type });
  const blob = await speech({ model, voice, input: text });
  idb.put('audio', key, { bytes: await blob.arrayBuffer(), type: blob.type, at: Date.now() }).then(trim).catch(() => {});
  return blob;
}

async function trim() {
  const all = await idb.keys('audio');
  if (all.length > MAX_CLIPS) await idb.remove('audio', all.slice(0, all.length - MAX_CLIPS));
}

function clipUrl(text, model = settings.ttsModel, voice = settings.ttsVoice) {
  const key = `${model}|${voice}|${text}`;
  if (urls.has(key)) return Promise.resolve(urls.get(key));
  if (!pending.has(key)) {
    pending.set(key, fetchClip(key, model, voice, text).then(blob => {
      const url = URL.createObjectURL(blob);
      urls.set(key, url);
      return url;
    }).finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

const hebrewVoice = () => window.speechSynthesis?.getVoices()
  .filter(v => /^(he|iw)/i.test(v.lang))
  .sort((a, b) => /natural|online|google|enhanced/i.test(b.name) - /natural|online|google|enhanced/i.test(a.name))[0];
window.speechSynthesis?.getVoices();

function sayOnDevice(text, cause) {
  const voice = hebrewVoice();
  if (!voice) throw Object.assign(new Error([cause?.message, 'No Hebrew voice available on this device.'].filter(Boolean).join(' ')), { friendly: true });
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = 0.9;
  speechSynthesis.speak(utterance);
}

export function stopSpeaking() {
  turn++;
  player.pause();
  window.speechSynthesis?.cancel();
}

async function play(url, mine) {
  if (mine !== turn) return;
  player.src = url;
  await player.play().catch(e => { if (e.name !== 'AbortError') throw e; });
}

export async function say(rawText) {
  const text = strip(rawText);
  if (!text) return;
  stopSpeaking();
  unlockAudio();
  const mine = turn;
  if (!hasKey()) return sayOnDevice(text);
  let url;
  try {
    url = await clipUrl(text);
  } catch (e) {
    if (mine === turn) sayOnDevice(text, e);
    return;
  }
  await play(url, mine);
}

export async function sayWith(model, voice, text) {
  stopSpeaking();
  unlockAudio();
  const mine = turn;
  await play(await clipUrl(text, model, voice), mine);
}

export async function playUrl(url) {
  stopSpeaking();
  await play(url, turn);
}

export function prefetch(texts) {
  if (!hasKey() || !navigator.onLine) return;
  for (const text of texts.map(strip)) if (text) clipUrl(text).catch(() => {});
}

export const clearClips = () => {
  urls.forEach(url => URL.revokeObjectURL(url));
  urls.clear();
  return idb.clear('audio').catch(() => {});
};
