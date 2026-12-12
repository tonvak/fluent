import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

const memory = new Map();
globalThis.localStorage = {
  getItem: k => memory.get(k) ?? null,
  setItem: (k, v) => memory.set(k, String(v)),
  removeItem: k => memory.delete(k),
};

localStorage.setItem('shotef.lang', 'en');
globalThis.window = {};
globalThis.Audio = class {};
const { extractJson, setKey } = await import('../js/api.js');
const { restoreSlips, filterFixes, applyVerdicts, cleanAnswers, cleanUpgrades } = await import('../js/check.js');
const { recall, review, dueWords, pickWord, streak, level, dayKey, totals } = await import('../js/srs.js');
const { mergeData, parseBackup, exportData } = await import('../js/store.js');
const { parseList, listText } = await import('../js/deck.js');
const { dealPrompt } = await import('../js/prompts.js');
const { strip } = await import('../js/text.js');
const { t, detectLang } = await import('../js/i18n.js');
const { RU } = await import('../js/ru.js');
const { reportText } = await import('../js/history.js');
const { qrGrid } = await import('../js/qr.js');
const { pack, packKey, unpack, encode, decode, isLocked, newCode, toLink, fromLink } = await import('../js/synccode.js');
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

test('restoreSlips puts back mistakes the transcript smoothed over', () => {
  const text = 'אחותי הלכה לים. היא קנתה גלידה.';
  const { transcript, slips } = restoreSlips(text, [
    { heard: 'אחותי הלך', correct: 'אחותי הלכה' }, { heard: 'קנה', correct: 'קנתה' }, { heard: 'גלידה', correct: 'גלידות' },
    { heard: 'לא נאמר', correct: 'לא קיים' }, { heard: 'ים', correct: 'ים' }, { heard: 'הי', correct: 'הי' }, null, {},
  ]);
  assert.equal(transcript, 'אחותי הלך לים. היא קנה גלידה.');
  assert.deepEqual(slips.map(s => s.heard), ['אחותי הלך', 'קנה', 'גלידה']);
  assert.equal(restoreSlips('הלכתי', [{ heard: 'הלך', correct: 'הלכת' }]).transcript, 'הלכתי');
  assert.deepEqual(restoreSlips(text, undefined), { transcript: text, slips: [] });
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

test('merge keeps the newest word', () => {
  const mine = backup({ words: [{ id: 'a', he: 'פקק', S: 1, last: 5 }] });
  const theirs = backup({ words: [{ id: 'a', he: 'פקק', S: 9, last: 9 }, { id: 'b', he: 'פקק', S: 3, last: 1 }, { id: 'c', he: 'גלידה', S: 1, last: 1 }] });
  assert.deepEqual(mergeData(mine, theirs).words.map(w => [w.he, w.S]), [['פקק', 9], ['גלידה', 1]]);
});

test('devices that drifted apart add up, however often they are merged', () => {
  const device = (secs, day, word) => ({ secs, days: { [day]: 1 }, practiced: { [word]: 1 } });
  const phone = backup({ profile: { devices: { phone: device(2400, '2026-12-01', 'גחמה') } } });
  const laptop = backup({ profile: { devices: { laptop: device(1500, '2026-12-02', 'גחמה'), phone: device(600, '2026-12-01', 'גחמה') } } });
  const once = mergeData(phone, laptop);
  for (const merged of [once, mergeData(once, laptop), mergeData(laptop, phone)]) {
    const { secs, days, practiced } = totals(merged.profile);
    assert.equal(secs, 3900);
    assert.deepEqual(days, { '2026-12-01': 1, '2026-12-02': 1 });
    assert.equal(practiced.get('גחמה'), 2);
  }
});

test('old backups keep their progress but lose the transcripts', () => {
  const old = backup({
    sessions: [{ id: 's1', word: 'גחמה', talked: 60, transcript: 'סוד' }, { id: 's2', word: 'גחמה', talked: 30 }],
    flags: [{ id: 'f', transcript: 'סוד', fix: {} }], profile: { secs: 90, days: { '2026-12-01': 2 }, recent: ['גחמה'] },
  });
  const { secs, days, practiced } = totals(mergeData(old, old).profile);
  assert.deepEqual([secs, days, practiced.get('גחמה'), old.profile.recent], [90, { '2026-12-01': 2 }, 2, ['גחמה']]);
  assert.ok(!JSON.stringify(old).includes('סוד'));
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
    assert.ok(w.he && w.en && w.ru && w.ex, w.he);
    assert.equal(strip(w.he + w.ex), w.he + w.ex);
  }
});

test('practiced words wait until the rest of the deck had a turn', () => {
  const deck = Array.from({ length: 299 }, (_, i) => ({ he: `w${i}` }));
  const practiced = {};
  const db = { profile: { recent: [], devices: { a: { secs: 0, days: {}, practiced } } }, words: [{ he: 'w0' }] };
  const play = () => {
    const { he } = pickWord(deck, db);
    db.profile.recent = [...db.profile.recent, he].slice(-80);
    practiced[he] = (practiced[he] || 0) + 1;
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

test('pasted lists are read in the shapes people paste', () => {
  const { words, skipped } = parseList([
    'פדיחה - embarrassing moment', '2. גחמה | whim | זאת סתם גחמה', 'awkward\tמביך', '• ללכת על ביצים', 'נודניק = nag: chill guy',
    'דחף, כמיהה, תובנה', 'בקיצור, מה שאני אומר', 'פְּדִיחָה', '', 'hello', `א${'ב'.repeat(60)}`,
  ].join('\n'));
  assert.deepEqual(words.map(w => [w.he, w.en, w.ex]), [
    ['פדיחה', 'embarrassing moment', ''], ['גחמה', 'whim', 'זאת סתם גחמה'], ['מביך', 'awkward', ''], ['ללכת על ביצים', '', ''],
    ['נודניק', 'nag', 'chill guy'], ['דחף', '', ''], ['כמיהה', '', ''], ['תובנה', '', ''], ['בקיצור, מה שאני אומר', '', ''],
  ]);
  assert.equal(skipped.length, 2);
});

test('editing a list keeps examples and survives a round trip', () => {
  const first = parseList('גחמה - whim - זאת סתם גחמה\nמביך - awkward: very').words;
  const again = parseList(listText(first), first).words;
  assert.deepEqual(again, first);
  assert.equal(parseList('גחמה - caprice', first).words[0].ex, 'זאת סתם גחמה');
});

test('a short list rotates instead of repeating', () => {
  const deck = ['א', 'ב', 'ג', 'ד'].map(he => ({ he }));
  const practiced = {};
  const db = { profile: { recent: [], devices: { a: { secs: 0, days: {}, practiced } } }, words: [] };
  let last;
  for (let i = 0; i < 40; i++) {
    const { he } = pickWord(deck, db);
    assert.notEqual(he, last);
    db.profile.recent.push(last = he);
    if (i % 2) practiced[he] = (practiced[he] || 0) + 1;
  }
  assert.equal(pickWord([{ he: 'א' }], db).he, 'א');
});

test('my list is backed up and merged by word', () => {
  const mine = backup({ mine: [{ id: 'x', he: 'גחמה', en: '' }] });
  const theirs = backup({ mine: [{ id: 'y', he: 'גחמה', en: 'whim' }, { id: 'z', he: 'מביך' }, { id: 'q', he: '' }] });
  assert.deepEqual(mergeData(mine, theirs).mine.map(w => [w.id, w.en]), [['גחמה', 'whim'], ['מביך', '']]);
  assert.ok('mine' in exportData());
});

test('the deal prompt asks only for what is missing', () => {
  assert.ok(!dealPrompt({ he: 'גחמה', en: 'whim', ex: 'x' }).includes('"ex"'));
  assert.match(dealPrompt({ he: 'גחמה', en: '', ex: '' }), /"spark":"","en":"","ex":""\}$/);
});

test('answers and upgrades drop anything empty, invented or already fixed', () => {
  const transcript = 'ראיתי את השכנה. היא עמד שם.';
  assert.deepEqual(cleanAnswers([null, 'x', { asked: 'a' }, { he: 'לְהִתְחַשֵּׁק', en: 'to feel like' }]).map(a => a.he), ['להתחשק']);
  assert.deepEqual(cleanAnswers(undefined), []);
  const upgrade = said => ({ said, better: 'נתקלתי בשכנה', en: 'ran into' });
  assert.deepEqual(cleanUpgrades([upgrade('ראיתי את השכנה'), upgrade('היא עמד'), upgrade('לא נאמר'), null], transcript, [{ said: 'היא עמד' }]).map(u => u.said), ['ראיתי את השכנה']);
});

test('the language follows the browser, and English is the fallback', () => {
  assert.equal(detectLang(['ru-RU', 'en']), 'ru');
  assert.equal(detectLang(['he-IL', 'ru', 'en']), 'ru');
  assert.equal(detectLang(['en-US', 'ru']), 'en');
  assert.equal(detectLang(['he-IL']), 'en');
  assert.equal(detectLang(['']), 'en');
  assert.equal(t('used {n}×', { n: 3 }), 'used 3×');
});

test('every text has a Russian version with the same placeholders', async () => {
  const texts = new Set();
  const folder = new URL('../js/', import.meta.url);
  for (const file of (await readdir(folder)).filter(f => f.endsWith('.js') && !['ru.js', 'debug.js'].includes(f))) {
    const code = await readFile(new URL(file, folder), 'utf8');
    for (const [, a, b] of code.matchAll(/\b(?:t|section|block|emptyNote)\((?:[^'`()]*\? )?'([^']+)'(?: : '([^']+)')?/g)) [a, b].filter(Boolean).forEach(x => texts.add(x));
  }
  const page = (await readFile(new URL('../index.html', import.meta.url), 'utf8')).replace(/^[\s\S]*<body>|<noscript>[\s\S]*$/g, '').replace(/<(\w+)[^>]*class="[^"]*\bhe\b[^"]*"[^>]*>[^<]*<\/\1>/g, '');
  for (const [, text] of page.matchAll(/>([^<]+)</g)) if (/[a-z]{2}/i.test(text)) texts.add(text.trim());
  for (const [, text] of page.matchAll(/(?:aria-label|title)="([^"]+)"/g)) texts.add(text);
  const fine = new Set(['Debug: last round', 'Copy debug info']);
  assert.ok(texts.size > 150, `only found ${texts.size}`);
  assert.deepEqual([...texts].filter(x => !RU[x] && !fine.has(x)), []);
  const slots = x => (x.match(/\{\w+\}/g) || []).sort().join();
  assert.deepEqual(Object.entries(RU).filter(([en, ru]) => slots(en) !== slots(ru)).map(([en]) => en), []);
});

test('the report has the mistakes, and what was said only if asked', () => {
  const result = { fluency: 4, fixes: [{ said: 'היא עמד', better: 'היא עמדה', why: 'היא is feminine' }], upgrades: [], answers: [{ asked: 'a word for red cheeks', he: 'להסמיק', en: 'to blush' }] };
  const at = new Date(2026, 11, 12, 10).getTime();
  const rounds = [
    { id: '2', at: at + 60000, he: 'פדיחה', en: '', secs: 30, typed: true, text: '' },
    { id: '1', at, he: 'פדיחה', en: 'embarrassing moment', secs: 65, typed: false, text: 'היא עמד שם.', result },
  ];
  const lines = said => [
    'Hebrew speaking practice, 12 December 2026', 'Words: 1 · Rounds: 2 · Time: 1m 35s', '',
    '1. פדיחה (embarrassing moment) · 1m 05s · fluency 4/5', ...said, '   Mistakes:', '   היא עמד ← היא עמדה (היא is feminine)',
    '   Questions and missing words:', '   a word for red cheeks — להסמיק — to blush', '',
    '2. פדיחה · 30s · typed · not analyzed', '', 'Corrections were made by AI and may be wrong.',
  ].join('\n');
  assert.equal(reportText(rounds, false), lines([]));
  assert.equal(reportText(rounds, true), lines(['   What was said:', '   היא עמד שם.']));
  assert.match(reportText([{ ...rounds[0], at: at + 864e5 }, rounds[1]], false), /12 December 2026 – 13 December 2026[^]*1\. פדיחה \(embarrassing moment\) · 12 December 2026 · /);
});

test('history survives a backup and a merge', () => {
  const round = { id: 'r1', at: 5, he: 'פדיחה', en: 'x', secs: 9, typed: false, text: 'שלום', result: { fluency: 3, fixes: [{ said: 'a', better: 'b', why: 'c' }], upgrades: [], answers: [] } };
  const backup = parseBackup(JSON.stringify({ app: 'shotef', history: [round, { he: 'no id' }, 'junk'] }));
  assert.deepEqual(backup.history, [round]);
  assert.deepEqual(mergeData(backup, backup).history, [round]);
});

// Fingerprints of codes that the jsQR scanner read back correctly.
const SCANNED = { 17: 'ce0b7eb8ca8c768d', 150: '3912c05bbf35c303', 700: '33574994175fe134', 1500: '8d70d7f95a24e419' };

test('QR codes still look like the ones a real scanner could read', () => {
  for (const [length, print] of Object.entries(SCANNED)) {
    const text = Array.from({ length: Number(length) }, (_, i) => 'aZ09-_.#'[(i * 7 + Number(length)) % 8]).join('');
    assert.equal(createHash('sha256').update(qrGrid(text).flat().map(Number).join('')).digest('hex').slice(0, 16), print, `length ${length}`);
  }
  assert.throws(() => qrGrid('x'.repeat(3000)));
});

const PAGE = 'https://tonvak.github.io/fluent/';
const phone = {
  words: [{ id: 'a', he: 'פדיחה', en: 'blunder', S: 2.123456, last: 1.7e12, reps: 3, added: 1.6e12 }],
  phrases: [{ id: 'b', he: 'מה שקרה זה ש', en: 'what happened', uses: 2, added: 1.6e12 }],
  flags: [], mine: [{ id: 'גחמה', he: 'גחמה', en: 'whim', ex: 'סתם גחמה.' }],
  profile: { devices: { phone: { secs: 2400, days: { '2026-12-11': 2 }, practiced: { 'פדיחה': 2 } } }, recent: [] },
};

test('a sync link carries everything', async () => {
  const data = await encode(pack(phone, 'sk-or-test')), link = toLink(data, PAGE);
  assert.ok(link.startsWith(`${PAGE}#sync=`));
  assert.equal(isLocked(data), false);
  assert.equal(fromLink(`look: ${link} `), data);
  assert.equal(fromLink('https://example.com'), null);
  const { backup, key } = unpack(await decode(fromLink(link)));
  const read = parseBackup(backup);
  assert.equal(key, 'sk-or-test');
  assert.equal(read.words[0].he, 'פדיחה');
  assert.equal(read.words[0].S, 2.12);
  assert.equal(read.mine[0].ex, 'סתם גחמה.');
  assert.deepEqual(read.profile.devices, phone.profile.devices);
  assert.equal(unpack(pack(phone)).key, '');
});

test('syncing both ways, twice, gives both devices the same totals', () => {
  const laptop = { words: [], phrases: [], flags: [], mine: [], profile: { devices: { laptop: { secs: 1500, days: { '2026-12-12': 1 }, practiced: { 'פדיחה': 1 } } }, recent: [] } };
  const send = (from, to) => mergeData(to, parseBackup(unpack(pack(from)).backup));
  let a = phone, b = laptop;
  for (let i = 0; i < 2; i++) { b = send(a, b); a = send(b, a); }
  for (const side of [a, b]) {
    assert.equal(totals(side.profile).secs, 3900);
    assert.equal(totals(side.profile).practiced.get('פדיחה'), 3);
    assert.equal(side.words.length, 1);
    assert.equal(side.phrases.length, 1);
  }
});

test('an invitation holds the key and nothing else', async () => {
  const { keyOnly, key, backup } = unpack(await decode(await encode(packKey('sk-or-guest'))));
  assert.deepEqual([keyOnly, key, parseBackup(backup).words.length], [true, 'sk-or-guest', 0]);
  assert.equal(unpack(pack(phone)).keyOnly, false);
});

test('a locked link opens only with its code', async () => {
  const code = newCode(), data = await encode(pack(phone, 'sk-or-test'), code);
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(isLocked(data), true);
  assert.equal(unpack(await decode(data, code.toLowerCase().replace('-', ' '))).key, 'sk-or-test');
  await assert.rejects(decode(data, 'AAAA-AAAA'));
});
