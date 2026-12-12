import { strip } from './text.js';

// What a sync link or QR code carries: words, lifelines, the pasted list, every device's counters and, if asked, the API key.
// It sits after the # of the link, which browsers never send to a server.
const MARK = '#sync=';
const PLAIN = 0, DEFLATED = 1, LOCKED = 2;
const MAX_BYTES = 5e6;
const MINUTE = 60000;
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const KDF_ROUNDS = 600000;
const SALT_BYTES = 16, IV_BYTES = 12;

const minutes = time => Math.floor(time / MINUTE);

export const pack = ({ words, phrases, mine, profile }, key = '') => JSON.stringify({
  v: 1,
  w: words.map(w => [w.he, w.en, Math.round(w.S * 100) / 100, minutes(w.last), w.reps, minutes(w.added)]),
  p: phrases.map(p => [p.he, p.en, p.uses, minutes(p.added)]),
  m: mine.map(w => [w.he, w.en, w.ex]),
  d: profile.devices,
  ...(key && { k: key }),
});

// An invitation: the key alone, for sharing the app with someone else.
export const packKey = key => JSON.stringify({ v: 1, k: key });

const rows = list => (Array.isArray(list) ? list : []).filter(Array.isArray);

// Returns the same shape as a backup file, so it goes through the same cleaning and merging.
export function unpack(text) {
  const { v, w, p, m, d, k } = JSON.parse(text);
  if (v !== 1) throw new Error('Unknown version');
  const backup = {
    app: 'shotef',
    version: 2,
    words: rows(w).map(([he, en, S, last, reps, added]) => ({ id: strip(he), he, en, S, last: last * MINUTE, reps, added: added * MINUTE })),
    phrases: rows(p).map(([he, en, uses, added]) => ({ id: strip(he), he, en, uses, added: added * MINUTE })),
    mine: rows(m).map(([he, en, ex]) => ({ id: strip(he), he, en, ex })),
    profile: { devices: d || {}, recent: [] },
  };
  return { keyOnly: !d, backup: JSON.stringify(backup), key: typeof k === 'string' && /^[\x21-\x7e]{1,200}$/.test(k) ? k : '' };
}

async function pipe(bytes, transform) {
  const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader();
  const chunks = [];
  let size = 0;
  for (let { done, value } = await reader.read(); !done; { done, value } = await reader.read()) {
    size += value.length;
    if (size > MAX_BYTES) throw new Error('Too much data');
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

const join = (...parts) => Uint8Array.from(parts.flatMap(part => [...part]));
const toText = bytes => btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromText = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function squeeze(text) {
  const bytes = new TextEncoder().encode(text);
  if (!globalThis.CompressionStream) return join([PLAIN], bytes);
  return join([DEFLATED], await pipe(bytes, new CompressionStream('deflate-raw')));
}

async function unsqueeze(bytes) {
  const body = bytes.slice(1);
  return new TextDecoder().decode(bytes[0] === DEFLATED ? await pipe(body, new DecompressionStream('deflate-raw')) : body);
}

async function secretFrom(code, salt) {
  const letters = new TextEncoder().encode(code.toUpperCase().replace(/[^A-Z0-9]/g, ''));
  const base = await crypto.subtle.importKey('raw', letters, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: KDF_ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export function newCode() {
  const letters = [...crypto.getRandomValues(new Uint32Array(8))].map(n => CODE_LETTERS[n % CODE_LETTERS.length]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

// With a code the data is encrypted, because a link may travel through a chat or an email.
export async function encode(text, code) {
  const bytes = await squeeze(text);
  if (!code) return toText(bytes);
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES)), iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await secretFrom(code, salt), bytes);
  return toText(join([LOCKED], salt, iv, new Uint8Array(locked)));
}

export const isLocked = data => fromText(data)[0] === LOCKED;

export async function decode(data, code = '') {
  let bytes = fromText(data);
  if (bytes[0] === LOCKED) {
    const salt = bytes.slice(1, 1 + SALT_BYTES), iv = bytes.slice(1 + SALT_BYTES, 1 + SALT_BYTES + IV_BYTES);
    bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await secretFrom(code, salt), bytes.slice(1 + SALT_BYTES + IV_BYTES)));
  }
  return unsqueeze(bytes);
}

// Chat apps drop a dash or underscore at the end of a link, so it always ends in a letter.
export const toLink = (data, page) => `${page}${MARK}${data}E`;
export const fromLink = text => String(text).match(/#sync=([\w-]+)E/)?.[1] || null;
