const DAY = 864e5;
export const DUE = 0.9;
export const NEW_STABILITY = 0.5;

export const recall = (word, now = Date.now()) =>
  Math.pow(0.9, Math.max(0, now - word.last) / DAY / word.S);

export function review(word, used, now = Date.now()) {
  const r = recall(word, now);
  if (used) {
    word.S = Math.min(365, word.S * (1.6 + 1.4 * (1 - r) + 0.15 * Math.min(word.reps, 6)));
    word.reps++;
  } else {
    word.S = Math.max(0.2, word.S * 0.5);
  }
  word.last = now;
  return word;
}

export const dueWords = (words, count, now = Date.now()) => words
  .map(word => ({ word, r: recall(word, now) }))
  .filter(x => x.r < DUE)
  .sort((a, b) => a.r - b.r)
  .slice(0, count)
  .map(x => x.word);

export function dayKey(time = Date.now()) {
  const d = new Date(time);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

export function streak(days, now = Date.now()) {
  const day = new Date(now);
  day.setHours(12, 0, 0, 0);
  if (!days[dayKey(day)]) day.setDate(day.getDate() - 1);
  let count = 0;
  while (days[dayKey(day)] > 0) {
    count++;
    day.setDate(day.getDate() - 1);
  }
  return count;
}

const LEVELS = [
  [0, 'First words'], [600, 'Warming up'], [3600, 'Getting going'], [3 * 3600, 'Talker'],
  [10 * 3600, 'Chatterbox'], [25 * 3600, 'Smooth'], [60 * 3600, 'Fluent'], [100 * 3600, 'Native-ish'],
];

export function level(secs) {
  const index = LEVELS.findLastIndex(([from]) => secs >= from);
  const [from, name] = LEVELS[index];
  const next = LEVELS[index + 1];
  return { index, name, progress: next ? (secs - from) / (next[0] - from) : 1, next: next?.[1], secsLeft: next ? next[0] - secs : 0 };
}

// Every device only ever adds to its own counters, so copies can be merged in any order without counting twice.
export function totals({ devices }) {
  const all = { secs: 0, days: {}, practiced: new Map() };
  for (const { secs, days, practiced } of Object.values(devices)) {
    all.secs += secs;
    for (const [day, n] of Object.entries(days)) all.days[day] = (all.days[day] || 0) + n;
    for (const [word, n] of Object.entries(practiced)) all.practiced.set(word, (all.practiced.get(word) || 0) + n);
  }
  return all;
}

// Prefers the least-practiced words, so nothing repeats before the rest of the deck has had a turn.
// On a short list only the last half counts as recent, otherwise every word would.
export function pickWord(deck, { profile, words }) {
  const inDeck = new Set(deck.map(w => w.he));
  const recent = new Set(profile.recent.filter(he => inDeck.has(he)).slice(-Math.floor(deck.length / 2)));
  if (deck.length < 2) recent.clear();
  const saved = new Set(words.map(w => w.he));
  const rested = deck.filter(w => !recent.has(w.he));
  const fresh = rested.filter(w => !saved.has(w.he));
  const candidates = fresh.length ? fresh : rested;
  const counts = totals(profile).practiced;
  const timesPracticed = w => counts.get(w.he) || 0;
  const fewest = candidates.reduce((min, w) => Math.min(min, timesPracticed(w)), Infinity);
  const pool = candidates.filter(w => timesPracticed(w) === fewest);
  return pool[Math.floor(Math.random() * pool.length)];
}
