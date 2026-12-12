import * as idb from './idb.js';
import { NEW_STABILITY, dayKey } from './srs.js';
import { strip, uid } from './text.js';

const LISTS = ['words', 'phrases', 'sessions', 'flags', 'mine'];
const emptyProfile = () => ({ secs: 0, days: {}, recent: [] });
const RECENT = 80;

export const db = { words: [], phrases: [], sessions: [], flags: [], mine: [], profile: emptyProfile() };

export const DEFAULTS = {
  dealModel: 'google/gemini-3.5-flash-lite',
  checkModel: 'google/gemini-3.8-flash',
  verifyModel: '',
  ttsModel: 'google/gemini-3.8-flash-tts',
  ttsVoice: 'Kore',
  verify: true,
  keepTranscripts: true,
  duration: 60,
  deckSource: 'builtin',
};

const readLocal = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const writeLocal = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

let overrides = readLocal('shotef.settings') || {};
export const settings = { ...DEFAULTS, ...overrides };

export function setSetting(name, value) {
  settings[name] = value;
  if (value === DEFAULTS[name]) delete overrides[name];
  else overrides[name] = value;
  writeLocal('shotef.settings', overrides);
}

export async function load() {
  for (const name of [...LISTS, 'profile']) {
    const saved = await idb.get('data', name).catch(() => readLocal(`shotef.data.${name}`));
    if (saved) db[name] = saved;
  }
  navigator.storage?.persist?.().catch(() => {});
}

export async function persist(...names) {
  for (const name of names) {
    try {
      await idb.put('data', name, db[name]);
    } catch {
      if (!writeLocal(`shotef.data.${name}`, db[name])) throw new Error('This browser is out of storage. Export your data in Settings.');
    }
  }
}

export const findWord = he => db.words.find(w => w.he === strip(he));
export const findPhrase = he => db.phrases.find(p => p.he === strip(he));

export function addWord({ he, en }) {
  if (!strip(he) || findWord(he)) return;
  const now = Date.now();
  db.words.push({ id: uid(), he: strip(he), en: strip(en), S: NEW_STABILITY, last: now, reps: 0, added: now });
  return persist('words');
}

export function addPhrase({ he, en }) {
  if (!strip(he) || findPhrase(he)) return;
  db.phrases.push({ id: uid(), he: strip(he), en: strip(en), uses: 0, added: Date.now() });
  return persist('phrases');
}

export function removeItem(list, id) {
  db[list] = db[list].filter(item => item.id !== id);
  return persist(list);
}

export function setMine(words) {
  db.mine = words;
  return persist('mine');
}

export function fillWord(he, { en, ex }) {
  const listed = db.mine.find(w => w.he === he), saved = findWord(he);
  if (listed) Object.assign(listed, { en: listed.en || en, ex: listed.ex || ex });
  if (saved) saved.en ||= en;
  return persist('mine', 'words');
}

export function markDealt(he) {
  db.profile.recent = [...db.profile.recent.filter(w => w !== he), he].slice(-RECENT);
  return persist('profile');
}

export function addSession(session) {
  db.sessions.push(session);
  countSession(db.profile, session);
  return persist('sessions', 'profile');
}

function countSession(profile, session) {
  const day = dayKey(session.at);
  profile.secs += session.talked;
  profile.days[day] = (profile.days[day] || 0) + 1;
}

export const exportData = () => ({
  app: 'shotef',
  version: 1,
  exportedAt: new Date().toISOString(),
  ...Object.fromEntries([...LISTS, 'profile'].map(name => [name, db[name]])),
  settings: Object.fromEntries(Object.keys(DEFAULTS).map(name => [name, settings[name]])),
});

const num = (value, fallback = 0) => Number.isFinite(Number(value)) && value !== null ? Number(value) : fallback;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const cleanPair = p => isRecord(p) && strip(p.he) ? { he: strip(p.he), en: strip(p.en) } : null;

const CLEAN = {
  words: w => ({ id: String(w.id), he: strip(w.he), en: strip(w.en), S: Math.min(365, Math.max(0.2, num(w.S, NEW_STABILITY))), last: num(w.last, Date.now()), reps: num(w.reps), added: num(w.added, Date.now()) }),
  phrases: p => ({ id: String(p.id), he: strip(p.he), en: strip(p.en), uses: num(p.uses), added: num(p.added, Date.now()) }),
  sessions: s => ({
    id: String(s.id), at: num(s.at), word: strip(s.word), wordEn: strip(s.wordEn), dur: num(s.dur), talked: num(s.talked),
    ...(typeof s.transcript === 'string' && { transcript: strip(s.transcript) }),
    fixes: (Array.isArray(s.fixes) ? s.fixes : []).filter(isRecord), phrase: cleanPair(s.phrase), fluency: num(s.fluency),
  }),
  flags: f => ({ ...f, id: String(f.id) }),
  mine: w => ({ id: strip(w.he), he: strip(w.he), en: strip(w.en), ex: strip(w.ex) }),
};

export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { /* handled below */ }
  if (data?.app !== 'shotef') throw new Error('That isn’t a Shotef backup file.');
  const clean = {};
  for (const list of LISTS) {
    clean[list] = (Array.isArray(data[list]) ? data[list] : [])
      .filter(item => isRecord(item) && item.id && (!['words', 'phrases', 'mine'].includes(list) || strip(item.he)))
      .map(CLEAN[list]);
  }
  const p = isRecord(data.profile) ? data.profile : {};
  clean.profile = {
    secs: num(p.secs),
    days: Object.fromEntries(Object.entries(isRecord(p.days) ? p.days : {}).filter(([day]) => /^\d{4}-\d\d-\d\d$/.test(day)).map(([day, n]) => [day, num(n)])),
    recent: (Array.isArray(p.recent) ? p.recent : []).map(strip).slice(-RECENT),
  };
  clean.settings = Object.fromEntries(Object.entries(isRecord(data.settings) ? data.settings : {})
    .filter(([name, value]) => name in DEFAULTS && typeof value === typeof DEFAULTS[name]));
  return clean;
}

const byId = (mine, theirs, pick) => {
  const all = new Map(mine.map(item => [item.id, item]));
  for (const item of theirs) all.set(item.id, all.has(item.id) ? pick(all.get(item.id), item) : item);
  return [...all.values()];
};

// The same word saved separately on two devices has two ids but is still one word.
const byHebrew = (items, pick) => {
  const all = new Map();
  for (const item of items) all.set(item.he, all.has(item.he) ? pick(all.get(item.he), item) : item);
  return [...all.values()];
};

export function mergeData(mine, theirs) {
  const newest = (a, b) => b.last > a.last ? b : a;
  const mostUsed = (a, b) => b.uses > a.uses ? b : a;
  const known = new Set(mine.sessions.map(s => s.id));
  const profile = { secs: mine.profile.secs, days: { ...mine.profile.days }, recent: mine.profile.recent };
  theirs.sessions.filter(s => !known.has(s.id)).forEach(s => countSession(profile, s));
  profile.secs = Math.max(profile.secs, theirs.profile.secs);
  for (const [day, n] of Object.entries(theirs.profile.days)) profile.days[day] = Math.max(profile.days[day] || 0, n);
  return {
    words: byHebrew(byId(mine.words, theirs.words, newest), newest),
    phrases: byHebrew(byId(mine.phrases, theirs.phrases, mostUsed), mostUsed),
    sessions: byId(mine.sessions, theirs.sessions, a => a).sort((a, b) => a.at - b.at),
    flags: byId(mine.flags, theirs.flags, a => a),
    mine: byId(mine.mine, theirs.mine, (a, b) => ({ ...a, en: a.en || b.en, ex: a.ex || b.ex })),
    profile,
  };
}

export async function importData(backup, mode) {
  const { settings: theirSettings, ...data } = backup;
  Object.assign(db, mode === 'merge' ? mergeData(db, data) : data);
  if (mode === 'replace') for (const [name, value] of Object.entries(theirSettings)) setSetting(name, value);
  await persist(...LISTS, 'profile');
}

export async function deleteEverything() {
  await Promise.all([idb.clear('data'), idb.clear('audio')]).catch(() => {});
  Object.keys(localStorage).filter(key => key.startsWith('shotef.')).forEach(key => localStorage.removeItem(key));
}
