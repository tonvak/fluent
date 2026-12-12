// Adds words from a real frequency list to data/words.json, keeping what is already there. Run offline, never shipped to the browser.
//   OPENROUTER_API_KEY=... node scripts/build-deck.mjs [--limit 120] [--budget 5] [--model id]
// Progress is cached in scripts/.cache, so a stopped run continues where it left off.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { strip } from '../js/text.js';

const LIST_URL = 'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/he/he_50k.txt';
const API = 'https://openrouter.ai/api/v1/chat/completions';
const FIRST_RANK = 1500, LAST_RANK = 15000;
const BATCH = 50, PARALLEL = 5;
const POS = ['noun', 'verb', 'adj', 'expr'], LEVELS = ['B1', 'B2', 'C1'];

const root = path.resolve(import.meta.dirname, '..');
const cacheDir = path.join(root, 'scripts', '.cache');
const listFile = path.join(cacheDir, 'he_50k.txt');
const deckFile = path.join(root, 'data', 'words.json');

const { values: args } = parseArgs({
  options: {
    limit: { type: 'string' },
    budget: { type: 'string', default: '5' },
    model: { type: 'string', default: 'anthropic/claude-sonnet-5.5' },
  },
});
const key = process.env.OPENROUTER_API_KEY;
if (!key) {
  console.error('Set OPENROUTER_API_KEY first.');
  process.exit(1);
}

const prompt = words => `You are a native Israeli Hebrew speaker building a word deck for a speaking game. The players already know beginner Hebrew.
Below are tokens from movie subtitles. Many are inflected forms, names, places, function words, typos or rare words.

For each token, decide: is it a form of a real, common word that Israelis use in everyday casual conversation, and does it instantly bring up a story, a strong opinion, gossip or an awkward memory? Be picky: most tokens fail. Skip dull objects, foods, animals, body parts, tools and plain actions such as zipper, cucumber or to fold. Skip names, places, numbers, pronouns, prepositions, function words, literary or formal words, subtitle junk and beginner words. If you are not sure, skip it.

For each one you keep, return:
- "token": the token exactly as given
- "he": dictionary form, no nikud: infinitive for verbs, singular for nouns, masculine singular for adjectives
- "en": English gloss, 1-3 words
- "pos": noun, verb, adj or expr
- "level": B1, B2 or C1
- "ex": one short, funny or relatable sentence, at most 12 words, that an Israeli would really say with this word. No nikud

Return ONLY JSON: {"keep":[{"token":"","he":"","en":"","pos":"","level":"","ex":""}]}

Tokens:
${words.join('\n')}`;

async function ask(words) {
  const res = await fetch(API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Shotef deck builder' },
    body: JSON.stringify({
      model: args.model,
      max_tokens: 8000,
      reasoning: { effort: 'low' },
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt(words) }],
    }),
  });
  const body = await res.json();
  if (!res.ok || body.error) throw Object.assign(new Error(body.error?.message || `HTTP ${res.status}`), { status: res.status });
  const text = body.choices[0].message.content;
  return { keep: JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).keep, cost: body.usage?.cost || 0 };
}

async function askWithRetry(words) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask(words);
    } catch (e) {
      if (attempt === 3 || [401, 402, 403].includes(e.status)) throw e;
      await new Promise(resolve => setTimeout(resolve, attempt * 3000));
    }
  }
}

fs.mkdirSync(cacheDir, { recursive: true });
if (!fs.existsSync(listFile)) {
  const res = await fetch(LIST_URL);
  if (!res.ok) throw new Error(`Couldn’t download the word list: HTTP ${res.status}`);
  fs.writeFileSync(listFile, await res.text());
}

const ranks = new Map(fs.readFileSync(listFile, 'utf8').trim().split('\n').map((line, i) => [strip(line.split(' ')[0]), i + 1]));
const tokens = [...ranks]
  .filter(([word, rank]) => rank >= FIRST_RANK && rank <= LAST_RANK && /^[א-ת]{2,}$/.test(word))
  .map(([word]) => word)
  .slice(0, args.limit ? Number(args.limit) : undefined);

const progressFile = path.join(cacheDir, `${args.model.replaceAll('/', '_')}.jsonl`);
const done = fs.existsSync(progressFile) ? fs.readFileSync(progressFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
const answered = new Set(done.flatMap(d => d.words));
const todo = tokens.filter(word => !answered.has(word));
const batches = Array.from({ length: Math.ceil(todo.length / BATCH) }, (_, i) => todo.slice(i * BATCH, (i + 1) * BATCH));
console.log(`${tokens.length} candidates, ${todo.length} to ask about, budget $${args.budget}`);

let spent = 0, finished = 0, stopReason = null;
async function worker() {
  while (batches.length && !stopReason) {
    if (spent >= Number(args.budget)) {
      stopReason = 'budget reached';
      return;
    }
    const words = batches.shift();
    try {
      const { keep, cost } = await askWithRetry(words);
      spent += cost;
      const entry = { words, keep: Array.isArray(keep) ? keep.filter(k => words.includes(k.token)) : [] };
      done.push(entry);
      fs.appendFileSync(progressFile, `${JSON.stringify(entry)}\n`);
      console.log(`batch ${++finished}: kept ${entry.keep.length}/${words.length}, $${spent.toFixed(3)} so far`);
    } catch (e) {
      if ([401, 402, 403].includes(e.status)) stopReason = e.message;
      else console.warn(`batch skipped (run again to retry): ${e.message}`);
    }
  }
}
await Promise.all(Array.from({ length: PARALLEL }, worker));

const deck = new Map(JSON.parse(fs.readFileSync(deckFile, 'utf8')).map(word => [word.he, word]));
const kept = done.flatMap(d => d.keep).sort((a, b) => ranks.get(a.token) - ranks.get(b.token));
for (const { he, en, pos, level, ex } of kept) {
  const word = strip(he);
  if (!/^[א-ת'׳" ]{2,}$/.test(word) || !strip(en) || !strip(ex) || !POS.includes(pos) || !LEVELS.includes(level) || deck.has(word)) continue;
  deck.set(word, { he: word, en: strip(en), pos, level, ex: strip(ex) });
}

if (stopReason) console.warn(`Stopped early: ${stopReason}. Run again to continue.`);
const complete = !args.limit && !stopReason;
const outFile = complete ? deckFile : path.join(cacheDir, 'partial-deck.json');
fs.writeFileSync(outFile, `[\n${[...deck.values()].map(w => JSON.stringify(w)).join(',\n')}\n]\n`);
console.log(`${deck.size} words written to ${path.relative(root, outFile)}. Cost: $${spent.toFixed(3)}.`);
if (!complete) console.log('This was a partial run, so data/words.json was left alone.');
