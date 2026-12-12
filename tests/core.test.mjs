import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const memory = new Map();
globalThis.localStorage = {
  getItem: k => memory.get(k) ?? null,
  setItem: (k, v) => memory.set(k, String(v)),
  removeItem: k => memory.delete(k),
};

const { extractJson, setKey } = await import('../js/api.js');
const { filterFixes, applyVerdicts } = await import('../js/check.js');
const { recall, review, dueWords, pickWord, streak, level, dayKey } = await import('../js/srs.js');
const { mergeData, parseBackup, exportData } = await import('../js/store.js');
const { strip } = await import('../js/text.js');
const DAY = 864e5;

test('strip removes nikud', () => assert.equal(strip('שָׁלוֹם'), 'שלום'));

test('extractJson survives fences, prose and braces inside strings', () => {
  assert.deepEqual(extractJson('Sure!\n```json\n{"a":"x } y","b":{"c":1}}\n``` done {'), { a: 'x } y', b: { c: 1 } });
  assert.deepEqual(extractJson('{oops} {"a":1}'), { a: 1 });
  assert.equal(extractJson('{"a": 1'), null);
  assert.equal(extractJson(null), null);
});

test('filterFixes drops unsure, invented and no-op fixes', () => {
  const transcript = 'היא עמד ליד הקופה, עם עגלה מלא.';
  const fix = (said, better, confidence = 0.9) => ({ said, better, confidence });
  const { kept, dropped } = filterFixes([
    fix('היא עמד', 'היא עמדה'),
    fix('עגלה מלא', 'עגלה מלאה', 0.5),
    fix('לא נאמר', 'משהו'),
    fix('הקופה,', 'הַקּוּפָּה'),
    { said: 'עם', better: 'של' },
    fix('הקופה עם', 'הקופה ועם'),
    null,
  ], transcript);
  assert.deepEqual(kept.map(f => f.better), ['היא עמדה', 'הקופה ועם']);
  assert.equal(dropped.length, 5);
  assert.deepEqual(filterFixes('nonsense', transcript), { kept: [], dropped: [] });
});

test('applyVerdicts shows only explicit keeps', () => {
  const { kept, dropped } = applyVerdicts([{ said: 'a' }, { said: 'b' }, { said: 'c' }],
    [{ id: 0, verdict: 'keep' }, { id: '1', verdict: 'drop', reason: 'fine as is' }]);
  assert.deepEqual(kept.map(f => f.said), ['a']);
  assert.deepEqual(dropped.map(f => f.reason), ['fine as is', 'no verdict']);
});

test('forgetting curve', () => {
  const now = Date.now();
  const word = { S: 2, last: now - 2 * DAY, reps: 0 };
  assert.ok(Math.abs(recall(word, now) - 0.9) < 1e-9);
  assert.ok(Math.abs(review({ ...word }, true, now).S - 2 * 1.74) < 1e-9);
  assert.equal(review({ ...word }, false, now).S, 1);
  assert.equal(review({ S: 0.2, last: now, reps: 0 }, false, now).S, 0.2);
  assert.equal(dueWords([{ ...word, last: now }, { ...word, last: now - 3 * DAY }], 3, now).length, 1);
});

test('streak counts today or yesterday as current', () => {
  const now = new Date(2026, 2, 10, 9).getTime();
  const days = Object.fromEntries([1, 2, 3].map(n => [dayKey(now - n * DAY), 1]));
  assert.equal(streak(days, now), 3);
  assert.equal(streak({ ...days, [dayKey(now)]: 2 }, now), 4);
  assert.equal(streak({ [dayKey(now - 2 * DAY)]: 1 }, now), 0);
});

test('levels', () => {
  assert.equal(level(0).name, 'First words');
  assert.equal(level(600).name, 'Warming up');
  assert.equal(level(1e9).name, 'Native-ish');
});

const backup = extra => parseBackup(JSON.stringify({ app: 'shotef', ...extra }));

test('merge keeps the newest word and does not double count sessions', () => {
  const session = { id: 's1', at: 1.7e12, talked: 60, word: 'א' };
  const mine = backup({ words: [{ id: 'a', he: 'פקק', S: 1, last: 5 }], sessions: [session], profile: { secs: 60, days: { [dayKey(session.at)]: 1 } } });
  const theirs = backup({
    words: [{ id: 'a', he: 'פקק', S: 9, last: 9 }, { id: 'b', he: 'פקק', S: 3, last: 1 }, { id: 'c', he: 'גלידה', S: 1, last: 1 }],
    sessions: [session, { ...session, id: 's2', talked: 30 }],
    profile: { secs: 90, days: { [dayKey(session.at)]: 2 } },
  });
  const merged = mergeData(mine, theirs);
  assert.deepEqual(merged.words.map(w => [w.he, w.S]), [['פקק', 9], ['גלידה', 1]]);
  assert.equal(merged.sessions.length, 2);
  assert.equal(merged.profile.secs, 90);
  assert.equal(merged.profile.days[dayKey(session.at)], 2);
  assert.equal(mergeData(merged, theirs).profile.secs, 90);
});

test('backups reject foreign files and never contain the key', () => {
  assert.throws(() => parseBackup('{}'));
  assert.throws(() => parseBackup('nope'));
  setKey('sk-or-secret');
  assert.ok(!JSON.stringify(exportData()).includes('sk-or'));
});

test('every deck word is unique and has a gloss and an example', async () => {
  const deck = JSON.parse(await readFile(new URL('../data/words.json', import.meta.url), 'utf8'));
  assert.equal(new Set(deck.map(w => w.he)).size, deck.length);
  for (const w of deck) {
    assert.ok(w.he && w.en && w.ex, w.he);
    assert.equal(strip(w.he + w.ex), w.he + w.ex);
  }
});

test('practiced words wait until the rest of the deck had a turn', () => {
  const deck = Array.from({ length: 299 }, (_, i) => ({ he: `w${i}` }));
  const db = { profile: { recent: [] }, words: [{ he: 'w0' }], sessions: [] };
  const play = () => {
    const { he } = pickWord(deck, db);
    db.profile.recent = [...db.profile.recent, he].slice(-80);
    db.sessions.push({ word: he });
    return he;
  };
  const firstPass = new Set(Array.from({ length: 298 }, play));
  assert.equal(firstPass.size, 298);
  assert.ok(!firstPass.has('w0'));
  assert.ok(firstPass.has(play()));

  db.profile.recent = [];
  db.words = deck;
  assert.ok(pickWord(deck, db).he);
});
