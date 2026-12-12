import { db, settings } from './store.js';
import { strip } from './text.js';

const MAX_WORD = 40;
const BULLET = /^\s*(?:\d+[.)]|[-–—*•])\s+/;
const COLUMN = /\t|\s*\|\s*|\s+[-–—]+\s+|\s*=\s*|\s*:\s+/;
const isHebrew = text => /[א-ת]/.test(text);

let builtIn;

export async function loadBuiltIn() {
  if (!builtIn) {
    const res = await fetch('data/words.json');
    if (!res.ok) throw new Error('Couldn’t load the word deck.');
    builtIn = await res.json();
  }
  return builtIn;
}

export async function activeDeck() {
  if (!db.mine.length || !['mine', 'both'].includes(settings.deckSource)) return loadBuiltIn();
  if (settings.deckSource === 'mine') return db.mine;
  const mine = new Set(db.mine.map(w => w.he));
  return [...db.mine, ...(await loadBuiltIn()).filter(w => !mine.has(w.he))];
}

function splitColumns(line) {
  const columns = [];
  let rest = line;
  for (let found = rest.match(COLUMN); found && columns.length < 2; found = rest.match(COLUMN)) {
    columns.push(rest.slice(0, found.index));
    rest = rest.slice(found.index + found[0].length);
  }
  return [...columns, rest].map(strip);
}

function parseLine(line) {
  const text = line.replace(BULLET, '');
  const commaList = text.split(/\s*[,،;]\s*/).filter(Boolean);
  if (!COLUMN.test(text) && commaList.length > 2) return commaList.map(he => [strip(he)]);
  const columns = splitColumns(text);
  if (!isHebrew(columns[0]) && isHebrew(columns[1] || '')) [columns[0], columns[1]] = [columns[1], columns[0]];
  return [columns];
}

// One word per line, optionally followed by a meaning and an example. An example that was already known is kept.
export function parseList(text, previous = []) {
  const known = new Map(previous.map(w => [w.he, w]));
  const words = new Map(), skipped = [];
  for (const line of text.split(/\r?\n/).filter(l => l.trim())) {
    for (const [he, en = '', ex = ''] of parseLine(line)) {
      if (!isHebrew(he) || he.length > MAX_WORD) skipped.push(he || line.trim());
      else if (!words.has(he)) words.set(he, { id: he, he, en, ex: ex || known.get(he)?.ex || '' });
    }
  }
  return { words: [...words.values()], skipped };
}

export const listText = words => words.map(({ he, en }) => en ? `${he} - ${en.split(COLUMN).join(', ')}` : he).join('\n');
