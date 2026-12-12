import { t } from './i18n.js';

// The only file that talks to OpenRouter. Point BASE_URL at a Worker later and nothing else changes.
// The localStorage override exists for the mock server (see scripts/dev-server.mjs).
const BASE_URL = 'https://openrouter.ai/api/v1';
const KEY = 'shotef.key';
const MODELS_CACHE = 'shotef.models';
const MODELS_TTL = 24 * 3600e3;

const baseUrl = () => localStorage.getItem('shotef.baseUrl') || BASE_URL;

export const getKey = () => localStorage.getItem(KEY) || '';
export const hasKey = () => !!getKey();
export function setKey(value) {
  const key = value.trim();
  if (key) localStorage.setItem(KEY, key);
  else localStorage.removeItem(KEY);
}

const MESSAGES = {
  nokey: 'Add your OpenRouter key in Settings first.',
  auth: 'Key is wrong. Check it in Settings.',
  credits: 'Out of credits. Add some on openrouter.ai, or raise the key’s limit. Checking a recording needs a balance of at least $0.50.',
  rate: 'Too many requests, wait a moment.',
  toolarge: 'That recording is too big to send. Try a shorter round.',
  offline: 'You seem to be offline. Try again when you’re connected.',
  timeout: 'That took too long. Try again.',
  badjson: 'The model gave an odd answer. Try again.',
  model: 'This model can’t do that. Pick another one in Settings.',
  forbidden: 'This key isn’t allowed to use that model. Pick another one in Settings.',
  server: 'OpenRouter or the model is having trouble. Try again in a moment.',
};

export class ApiError extends Error {
  constructor(kind, detail = '') {
    super(t(MESSAGES[kind] || MESSAGES.server));
    this.kind = kind;
    this.friendly = true;
    this.detail = detail;
  }
}

const kindOfStatus = status => ({
  400: 'model', 401: 'auth', 402: 'credits', 403: 'forbidden', 404: 'model',
  408: 'timeout', 413: 'toolarge', 422: 'model', 429: 'rate', 504: 'timeout',
}[status] || 'server');

async function request(path, { body, timeout = 30000, auth = true, read = 'json' } = {}) {
  if (auth && !hasKey()) throw new ApiError('nokey');
  const headers = {};
  if (auth) {
    headers.Authorization = `Bearer ${getKey()}`;
    headers['HTTP-Referer'] = location.origin + location.pathname;
    headers['X-Title'] = 'Shotef';
  }
  if (body) headers['Content-Type'] = 'application/json';
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeout);
  try {
    const res = await fetch(baseUrl() + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body && JSON.stringify(body),
      signal: abort.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ApiError(kindOfStatus(res.status), `HTTP ${res.status} ${text.slice(0, 500)}`);
    }
    return read === 'blob' ? await res.blob() : await res.json();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (abort.signal.aborted) throw new ApiError('timeout');
    if (e instanceof SyntaxError) throw new ApiError('server', 'Response was not JSON');
    throw new ApiError('offline', e.message);
  } finally {
    clearTimeout(timer);
  }
}

export function extractJson(text) {
  const src = String(text ?? '');
  for (let start = src.indexOf('{'); start >= 0; start = src.indexOf('{', start + 1)) {
    let depth = 0, inString = false;
    for (let i = start; i < src.length; i++) {
      const c = src[i];
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try { return JSON.parse(src.slice(start, i + 1)); } catch { break; }
      }
    }
  }
  return null;
}

const contentText = content => Array.isArray(content)
  ? content.map(part => part.text || '').join('')
  : content || '';

// `log` collects every attempt, so the debug panel also sees failed ones.
export async function chatJson({ model, prompt, audio, maxTokens = 4000, timeout = 45000, fast = false, valid = () => true, log = [] }) {
  const info = findModel(model);
  const body = {
    model,
    max_tokens: maxTokens,
    messages: [{
      role: 'user',
      content: audio
        ? [{ type: 'text', text: prompt }, { type: 'input_audio', input_audio: audio }]
        : prompt,
    }],
  };
  if (!info || info.json) body.response_format = { type: 'json_object' };
  const effort = fast && ['minimal', 'low'].find(e => info?.efforts?.includes(e));
  if (effort) body.reasoning = { effort };

  for (let attempt = 1; attempt <= 2; attempt++) {
    const entry = { model, attempt, prompt };
    log.push(entry);
    const t0 = performance.now();
    try {
      const res = await request('/chat/completions', { body, timeout });
      if (res.error) throw new ApiError(kindOfStatus(+res.error.code), res.error.message);
      const raw = contentText(res.choices?.[0]?.message?.content);
      Object.assign(entry, { raw, servedBy: res.model, usage: res.usage, finish: res.choices?.[0]?.finish_reason });
      const json = extractJson(raw);
      if (json && valid(json)) return json;
    } catch (e) {
      entry.error = `${e.kind}: ${e.detail || e.message}`;
      throw e;
    } finally {
      entry.ms = Math.round(performance.now() - t0);
    }
  }
  throw new ApiError('badjson');
}

export function speechFormat(model) {
  const formats = findTtsModel(model)?.formats;
  if (formats?.length) return ['mp3', 'wav', 'pcm'].find(f => formats.includes(f));
  return /gemini/.test(model) ? 'wav' : 'mp3';
}

const SPEECH_STYLE = 'Speak natural, everyday Israeli Hebrew, clearly and at a relaxed pace.';

export async function speech({ model, voice, input }) {
  const format = speechFormat(model);
  const body = { model, input, response_format: format };
  if (voice) body.voice = voice;
  if (findTtsModel(model)?.instructions ?? /gemini/.test(model)) body.instructions = SPEECH_STYLE;
  if (/^elevenlabs\//.test(model)) body.provider = { options: { elevenlabs: { language_code: 'he' } } };
  if (/^speechify\//.test(model)) body.provider = { options: { speechify: { language: 'he' } } };
  const blob = await request('/audio/speech', { body, timeout: 40000, read: 'blob' });
  if (!blob.size) throw new ApiError('server', 'Empty audio');
  if (format === 'pcm') throw new ApiError('model', 'This voice model only returns raw PCM');
  return new Blob([blob], { type: format === 'wav' ? 'audio/wav' : 'audio/mpeg' });
}

// The key's limit is only a spending cap. The money is in /credits, which OpenRouter may refuse to show to a normal key.
export async function keyInfo() {
  const [key, credits] = await Promise.all([
    request('/key'),
    request('/credits').catch(() => null),
  ]);
  const { total_credits: bought, total_usage: used } = credits?.data || {};
  const known = Number.isFinite(bought) && Number.isFinite(used);
  return { ...key.data, balance: known ? Math.max(0, bought - used) : null };
}

export async function testKey(model) {
  const info = await keyInfo();
  await request('/chat/completions', { body: { model, max_tokens: 200, messages: [{ role: 'user', content: 'Reply with: ok' }] } });
  return info;
}

let catalog = null;
try { catalog = JSON.parse(localStorage.getItem(MODELS_CACHE)); } catch { /* refetched below */ }

const findModel = id => catalog?.chat.find(m => m.id === id);
export const findTtsModel = id => catalog?.tts.find(m => m.id === id);
export const getCatalog = () => catalog;

const slimChat = m => ({
  id: m.id,
  name: m.name,
  created: m.created,
  audio: !!m.architecture?.input_modalities?.includes('audio'),
  json: !!m.supported_parameters?.includes('response_format'),
  efforts: m.reasoning?.supported_efforts || [],
});

function slimTts(m) {
  const p = m.output_modalities?.find(o => o.type === 'speech')?.supported_parameters || {};
  return {
    id: m.id,
    name: m.name,
    formats: p.response_format?.values || [],
    voices: p.voice?.values || [],
    instructions: !!p.instructions,
  };
}

export async function loadCatalog({ force = false } = {}) {
  if (catalog && !force && Date.now() - catalog.at < MODELS_TTL) return catalog;
  const [chat, tts] = await Promise.all([
    request('/models', { auth: false }),
    request('/audio/speech/models', { auth: false }),
  ]);
  catalog = {
    at: Date.now(),
    chat: chat.data
      .filter(m => m.architecture?.output_modalities?.includes('text') && !m.id.endsWith(':batch'))
      .map(slimChat),
    tts: tts.data.map(slimTts),
  };
  try { localStorage.setItem(MODELS_CACHE, JSON.stringify(catalog)); } catch { /* cache only */ }
  return catalog;
}
