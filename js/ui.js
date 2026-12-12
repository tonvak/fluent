import { findWord, findPhrase, addWord, addPhrase } from './store.js';
import { say } from './tts.js';
import { t, translatePage, langButton, switchLang } from './i18n.js';

export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const clock = secs => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
export function duration(secs) {
  const total = Math.round(secs);
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
  if (h) return t('{h}h {m}m', { h, m });
  return m ? t('{m}m {s}s', { m, s: String(s).padStart(2, '0') }) : t('{s}s', { s });
}

const SPEAKER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';
const FLAG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4M5 4h13l-3 4.5L18 13H5"/></svg>';

export const speaker = text => `<button class="round" data-say="${esc(text)}" aria-label="${t('Hear it')}">${SPEAKER}</button>`;
export const hebrew = (text, tag = 'span') => `<${tag} class="he" lang="he" data-say="${esc(text)}">${esc(text)}</${tag}>`;
export const flagButton = index => `<button class="round plain" data-flag="${index}" aria-pressed="false" aria-label="${t('Wrong fix? Flag it')}" title="${t('Wrong fix?')}">${FLAG}</button>`;
export const removeButton = (list, id) => `<button class="round plain" data-remove="${list}" data-id="${esc(id)}" aria-label="${t('Remove')}">×</button>`;

export function saveButton(kind, { he, en }) {
  const saved = kind === 'word' ? findWord(he) : findPhrase(he);
  return `<button class="round${saved ? ' saved' : ''}" data-save="${kind}" data-he="${esc(he)}" data-en="${esc(en)}" aria-label="${t(saved ? 'Saved' : 'Save')}">${saved ? '✓' : '+'}</button>`;
}

let toastTimer;
export function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3500);
}

export const speak = text => say(text).catch(e => toast(e.friendly ? e.message : t('Couldn’t play that. Tap again.')));

export function openDialog(html, { dismissable = true } = {}) {
  const dialog = $('dialog');
  dialog.onclose = null;
  dialog.innerHTML = html;
  translatePage(dialog);
  dialog.oncancel = e => { if (!dismissable) e.preventDefault(); };
  dialog.onclick = e => { if (dismissable && e.target === dialog) dialog.close(); };
  if (!dialog.open) dialog.showModal();
  return dialog;
}

export function choose(title, body, options) {
  return new Promise(resolve => {
    const dialog = openDialog(`<h2>${esc(title)}</h2><p>${esc(body)}</p><div class="row">${options.map(([label, value], i) => `<button class="btn${i ? ' ghost' : ''}" value="${value}">${esc(label)}</button>`).join('')}<button class="btn ghost" value="">Cancel</button></div>`);
    dialog.returnValue = '';
    dialog.onclose = () => { dialog.onclose = null; resolve(dialog.returnValue); };
    dialog.querySelectorAll('button').forEach(b => { b.onclick = () => dialog.close(b.value); });
  });
}

export function confetti() {
  const colours = ['#e6b440', '#c8492f', '#3d7c5a', '#857b68'];
  $('burst').innerHTML = Array.from({ length: 40 }, (_, i) =>
    `<i style="left:${Math.random() * 100}%;background:${colours[i % 4]};animation-delay:${Math.random() * 0.4}s"></i>`).join('');
  setTimeout(() => { $('burst').innerHTML = ''; }, 2400);
}

export function restartAnimation(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

async function saveFrom(button) {
  const { save, he, en } = button.dataset;
  try {
    await (save === 'word' ? addWord : addPhrase)({ he, en });
  } catch (e) {
    toast(e.message);
    return;
  }
  for (const b of document.querySelectorAll('[data-save]')) {
    if (b.dataset.save !== save || b.dataset.he !== he) continue;
    b.classList.add('saved');
    b.textContent = '✓';
    b.setAttribute('aria-label', t('Saved'));
  }
}

export function initSharedButtons(onSaved) {
  $('langSlot').innerHTML = langButton();
  document.addEventListener('click', async e => {
    if (e.target.closest('[data-switch-lang]')) {
      switchLang();
      return;
    }
    const saveEl = e.target.closest('[data-save]');
    const sayEl = e.target.closest('[data-say]');
    if (saveEl) {
      await saveFrom(saveEl);
      onSaved();
    } else if (sayEl) {
      sayEl.setAttribute('aria-busy', 'true');
      await speak(sayEl.dataset.say);
      sayEl.removeAttribute('aria-busy');
    }
  });
}
