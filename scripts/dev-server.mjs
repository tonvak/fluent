// Static server plus a fake OpenRouter at /mock, so the app can be tried without a key or credits.
// In the browser console: localStorage['shotef.baseUrl'] = location.origin + '/mock'
// The fake key picks the behaviour: bad, broke, busy, garbled, rich, nobalance, or anything else for success.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const PORT = Number(process.env.PORT) || 8080;
const root = path.resolve(import.meta.dirname, '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
};
const ERRORS = { bad: [401, 'User not found.'], broke: [402, 'Add credits.'], busy: [429, 'Slow down.'] };

const LISTEN = {
  transcript: 'אתמול הלכתי לסופר וראיתי את השכנה שלי. היא עמדה ליד הקופה עם עגלה מלא בגלידה. היא אמרה שיש לה birthday party של הילד.',
  slips: [{ heard: 'היא עמד', correct: 'היא עמדה' }, { heard: 'עגלה מלא', correct: 'עגלה מלאה' }, { heard: 'לא נאמר', correct: 'בכלל לא' }],
  fluency: 4,
};
const CHECK = {
  fixes: [
    { said: 'היא עמד', better: 'היא עמדה', en: 'she stood', why: 'היא needs the feminine form', type: 'conjugation', word: 'לעמוד', confidence: 0.98 },
    { said: 'עגלה מלא', better: 'עגלה מלאה', en: 'full cart', why: 'עגלה is feminine', type: 'gender', word: 'מלא', confidence: 0.97 },
    { said: 'birthday party', better: 'מסיבת יום הולדת', en: 'birthday party', why: 'Hebrew for birthday party', type: 'english_fallback', word: 'יום הולדת', confidence: 1 },
    { said: 'הלכתי לסופר', better: 'הלכתי אל הסופר', en: 'went to the supermarket', why: 'style only', type: 'preposition', word: 'סופר', confidence: 0.8 },
    { said: 'לא נאמר בכלל', better: 'משהו אחר', en: 'invented', why: 'never said', type: 'other', word: 'משהו', confidence: 0.9 },
    { said: 'ליד הקופה', better: 'על יד הקופה', en: 'by the register', why: 'unsure', type: 'other', word: 'קופה', confidence: 0.4 },
  ],
  answers: [{ asked: 'a verb from גחמה', he: 'להתחשק', en: 'to suddenly feel like', example: 'פתאום התחשק לי שוקולד.', note: 'גחמה has no common verb. People say התחשק לי <i>.' }, { asked: 'empty' }, null],
  upgrades: [
    { said: 'ראיתי את השכנה', better: 'נתקלתי בשכנה', en: 'ran into the neighbor', why: 'shows it was by chance' },
    { said: 'לא נאמר', better: 'משהו', en: 'invented', why: 'never said' },
    { said: 'היא עמד', better: 'היא חיכתה', en: 'she waited', why: 'repeats a fix' },
  ],
  phrase: { he: 'מה שקרה זה ש', en: 'what happened is that' },
  used: ['סופר'], lifeline_used: true, fluency: 4, praise: 'Lovely <b>pace</b> in the supermarket scene',
  tip: 'Open with the moment it went wrong, then rewind.',
};
const VERIFY = { results: [0, 1, 2, 3].map(id => ({ id, verdict: id === 3 ? 'drop' : 'keep', reason: id === 3 ? 'The original is fine' : 'Clear mistake' })) };
const DEAL = { helpers: [{ he: 'סוֹפֶּר', en: 'supermarket' }, { he: 'קופה', en: 'checkout' }], spark: 'מה הדבר הכי מוזר שקנית פעם?', en: 'filled meaning', ex: 'משפט לדוגמה שהגיע מהמודל.' };

const chatModel = (id, name, audio, created) => ({
  id, name, created, architecture: { input_modalities: audio ? ['text', 'audio'] : ['text'], output_modalities: ['text'] },
  supported_parameters: ['response_format'], reasoning: { supported_efforts: ['low', 'minimal'] },
});
const MODELS = [
  chatModel('google/gemini-3.8-flash', 'Google: Gemini 3.8 Flash', true, 3), chatModel('google/gemini-3.5-flash-lite', 'Google: Gemini 3.5 Flash Lite', true, 2),
  chatModel('anthropic/claude-sonnet-5.5', 'Anthropic: Claude Sonnet 5.5', false, 4), chatModel('other/text-only', 'Other: Text Only', false, 1),
];
const ttsModel = (id, name, formats, voices) => ({
  id, name, output_modalities: [{ type: 'speech', supported_parameters: { response_format: { values: formats }, voice: { values: voices } } }],
});
const TTS = [
  ttsModel('google/gemini-3.8-flash-tts', 'Google: Gemini 3.8 Flash TTS', ['pcm', 'wav'], ['Kore', 'Puck', 'Leda']),
  ttsModel('elevenlabs/eleven-v4-turbo', 'ElevenLabs: Eleven v4 Turbo', ['mp3', 'pcm'], ['george', 'sarah']),
  ttsModel('hexgrad/kokoro-82m', 'Kokoro', ['mp3'], ['af_bella']),
];

function beep() {
  const rate = 16000, samples = rate / 4, wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples * 2, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.sin(i / 6) * 6000, 44 + i * 2);
  return wav;
}

function mock(route, key, body) {
  if (route === '/models') return { data: MODELS };
  if (route === '/audio/speech/models') return { data: TTS };
  if (ERRORS[key]) throw Object.assign(new Error(ERRORS[key][1]), { status: ERRORS[key][0] });
  if (route === '/key') return { data: { limit: 50, limit_remaining: 49.98, usage: 0.02 } };
  if (route === '/credits') {
    if (key === 'nobalance') throw Object.assign(new Error('Only management keys can do this'), { status: 403 });
    return { data: { total_credits: key === 'rich' ? 80 : 0, total_usage: 0.02 } };
  }
  if (route === '/audio/speech') {
    if (/gemini/.test(body.model) && body.response_format === 'mp3') throw Object.assign(new Error('mp3 not supported'), { status: 400 });
    return beep();
  }
  if (route !== '/chat/completions') throw Object.assign(new Error('No such route'), { status: 404 });
  const { content } = body.messages[0];
  const prompt = Array.isArray(content) ? content[0].text : content;
  const answer = /Proposed fixes/.test(prompt) ? VERIFY : /forensic transcriber/.test(prompt) ? LISTEN : /Hebrew speaking coach/.test(prompt) ? CHECK : /helper material/.test(prompt) ? DEAL : { ok: true };
  if (Array.isArray(content)) {
    const audio = Buffer.from(content[1].input_audio.data, 'base64');
    console.log(`audio: ${audio.length} bytes, ${audio.toString('latin1', 0, 4)}, ${audio.readUInt32LE(24)} Hz, ${audio.readUInt16LE(22)} channel, ${audio.readUInt16LE(34)} bit`);
  }
  const text = key === 'garbled' ? 'Sorry, {no' : `Here you go:\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``;
  return { model: body.model, choices: [{ finish_reason: 'stop', message: { content: text } }], usage: { prompt_tokens: 900, completion_tokens: 400, cost: 0.004 } };
}

const readBody = async req => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
};

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (pathname.startsWith('/mock/')) {
      const body = await readBody(req);
      await new Promise(resolve => setTimeout(resolve, 300));
      const out = mock(pathname.slice(5), req.headers.authorization?.replace('Bearer ', ''), body);
      res.writeHead(200, { 'Content-Type': Buffer.isBuffer(out) ? 'audio/wav' : 'application/json' });
      res.end(Buffer.isBuffer(out) ? out : JSON.stringify(out));
      return;
    }
    const file = path.join(root, decodeURIComponent(pathname.endsWith('/') ? `${pathname}index.html` : pathname));
    if (!file.startsWith(root + path.sep) || path.relative(root, file).split(path.sep).some(part => part.startsWith('.'))) throw Object.assign(new Error('Not found'), { status: 404 });
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch (e) {
    const status = e.status || (e.code === 'ENOENT' || e.code === 'EISDIR' ? 404 : 500);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: status, message: e.message } }));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}`));
