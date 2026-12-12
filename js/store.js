import * as idb from './idb.js';
import { NEW_STABILITY, dayKey } from './srs.js';
import { strip, uid } from './text.js';
import { t } from './i18n.js';

const LISTS = ['words', 'phrases', 'flags', 'mine', 'history'];
const emptyProfile = () => ({ devices: {}, recent: [] });
const RECENT = 80;
const DEVICE_KEY = 'shotef.device';
const LEGACY_DEVICE = 'legacy';

export const db = { words: [], phrases: [], flags: [], mine: [], history: [], profile: emptyProfile() };

export const DEFAULTS = {
  dealModel: 'google/gemini-3.5-flash-lite',
  checkModel: 'google/gemini-3.8-flash',
  verifyModel: '',
  ttsModel: 'google/gemini-3.8-flash-tts',
  ttsVoice: 'Kore',
  verify: true,
  duration: 60,
  deckSource: 'builtin',
  keepText: true,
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
  await dropHistory();
  navigator.storage?.persist?.().catch(() => {});
}

// Version 0.1 kept every round with its transcript. Only the counts are worth keeping.
function upgradeProfile(profile, sessions) {
  if (profile.devices) return profile;
  const practiced = {};
  for (const { word } of sessions) practiced[word] = (practiced[word] || 0) + 1;
  return { devices: { [LEGACY_DEVICE]: { secs: profile.secs || 0, days: profile.days || {}, practiced } }, recent: profile.recent || [] };
}

async function dropHistory() {
  const sessions = await idb.get('data', 'sessions').catch(() => readLocal('shotef.data.sessions'));
  const hasOldFlags = db.flags.some(f => 'transcript' in f);
  if (!sessions && db.profile.devices && !hasOldFlags) return;
  db.profile = upgradeProfile(db.profile, sessions || []);
  db.flags = db.flags.map(({ transcript, ...flag }) => flag);
  await persist('profile', 'flags');
  await idb.remove('data', ['sessions']).catch(() => {});
  localStorage.removeItem('shotef.data.sessions');
}

export async function persist(...names) {
  for (const name of names) {
    try {
      await idb.put('data', name, db[name]);
    } catch {
      if (!writeLocal(`shotef.data.${name}`, db[name])) throw new Error(t('This browser is out of storage. Export your data in Settings.'));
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

function deviceId() {
  const id = localStorage.getItem(DEVICE_KEY) || uid();
  localStorage.setItem(DEVICE_KEY, id);
  return id;
}

export function addRound({ word, secs }) {
  const mine = db.profile.devices[deviceId()] ??= { secs: 0, days: {}, practiced: {} };
  const day = dayKey();
  mine.secs += secs;
  mine.days[day] = (mine.days[day] || 0) + 1;
  mine.practiced[word] = (mine.practiced[word] || 0) + 1;
  return persist('profile');
}

export const exportData = () => ({
  app: 'shotef',
  version: 2,
  exportedAt: new Date().toISOString(),
  ...Object.fromEntries([...LISTS, 'profile'].map(name => [name, db[name]])),
  settings: Object.fromEntries(Object.keys(DEFAULTS).map(name => [name, settings[name]])),
});

const num = (value, fallback = 0) => Number.isFinite(Number(value)) && value !== null ? Number(value) : fallback;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const cleanCounts = (counts, valid) => Object.fromEntries(Object.entries(isRecord(counts) ? counts : {}).filter(([key]) => valid(key)).map(([key, n]) => [key, num(n)]));

const cleanRows = (list, names) => (Array.isArray(list) ? list : []).filter(isRecord).map(row => Object.fromEntries(names.map(name => [name, strip(row[name])])));
const cleanResult = r => ({
  fluency: num(r.fluency),
  fixes: cleanRows(r.fixes, ['said', 'better', 'why']),
  upgrades: cleanRows(r.upgrades, ['said', 'better', 'why']),
  answers: cleanRows(r.answers, ['asked', 'he', 'en', 'note']),
});

const CLEAN = {
  words: w => ({ id: String(w.id), he: strip(w.he), en: strip(w.en), S: Math.min(365, Math.max(0.2, num(w.S, NEW_STABILITY))), last: num(w.last, Date.now()), reps: num(w.reps), added: num(w.added, Date.now()) }),
  phrases: p => ({ id: String(p.id), he: strip(p.he), en: strip(p.en), uses: num(p.uses), added: num(p.added, Date.now()) }),
  flags: ({ transcript, ...f }) => ({ ...f, id: String(f.id) }),
  history: r => ({ id: String(r.id), at: num(r.at, Date.now()), he: strip(r.he), en: strip(r.en), secs: num(r.secs), typed: !!r.typed, text: strip(r.text), ...(isRecord(r.result) && { result: cleanResult(r.result) }) }),
  mine: w => ({ id: strip(w.he), he: strip(w.he), en: strip(w.en), ex: strip(w.ex) }),
};

export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { /* handled below */ }
  if (data?.app !== 'shotef') throw new Error(t('That isn’t a Shotef backup file.'));
  const clean = {};
  for (const list of LISTS) {
    clean[list] = (Array.isArray(data[list]) ? data[list] : [])
      .filter(item => isRecord(item) && item.id && (list === 'flags' || strip(item.he)))
      .map(CLEAN[list]);
  }
  const sessions = (Array.isArray(data.sessions) ? data.sessions : []).filter(isRecord);
  const profile = upgradeProfile(isRecord(data.profile) ? data.profile : {}, sessions);
  clean.profile = {
    devices: Object.fromEntries(Object.entries(isRecord(profile.devices) ? profile.devices : {}).filter(([, d]) => isRecord(d)).map(([id, d]) => [id, {
      secs: num(d.secs),
      days: cleanCounts(d.days, day => /^\d{4}-\d\d-\d\d$/.test(day)),
      practiced: cleanCounts(d.practiced, word => strip(word)),
    }])),
    recent: (Array.isArray(profile.recent) ? profile.recent : []).map(strip).slice(-RECENT),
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

const highest = (a, b) => {
  const all = { ...a };
  for (const [key, n] of Object.entries(b)) all[key] = Math.max(all[key] || 0, n);
  return all;
};

function mergeDevices(mine, theirs) {
  const all = { ...mine };
  for (const [id, d] of Object.entries(theirs)) {
    const own = all[id] || { secs: 0, days: {}, practiced: {} };
    all[id] = { secs: Math.max(own.secs, d.secs), days: highest(own.days, d.days), practiced: highest(own.practiced, d.practiced) };
  }
  return all;
}

export function mergeData(mine, theirs) {
  const newest = (a, b) => b.last > a.last ? b : a;
  const mostUsed = (a, b) => b.uses > a.uses ? b : a;
  return {
    words: byHebrew(byId(mine.words, theirs.words, newest), newest),
    phrases: byHebrew(byId(mine.phrases, theirs.phrases, mostUsed), mostUsed),
    flags: byId(mine.flags, theirs.flags, a => a),
    history: byId(mine.history || [], theirs.history || [], a => a),
    mine: byId(mine.mine, theirs.mine, (a, b) => ({ ...a, en: a.en || b.en, ex: a.ex || b.ex })),
    profile: { devices: mergeDevices(mine.profile.devices, theirs.profile.devices), recent: mine.profile.recent },
  };
}

export async function importData(backup, mode) {
  const { settings: theirSettings, ...data } = backup;
  Object.assign(db, mode === 'merge' ? mergeData(db, data) : data);
  // The backup may hold an older copy of this device's counters, so count on from a new one.
  if (mode === 'replace') localStorage.removeItem(DEVICE_KEY);
  if (mode === 'replace') for (const [name, value] of Object.entries(theirSettings)) setSetting(name, value);
  await persist(...LISTS, 'profile');
}

export async function deleteEverything() {
  await Promise.all([idb.clear('data'), idb.clear('audio')]).catch(() => {});
  Object.keys(localStorage).filter(key => key.startsWith('shotef.')).forEach(key => localStorage.removeItem(key));
}
