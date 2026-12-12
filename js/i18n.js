import { RU } from './ru.js';

const KEY = 'shotef.lang';
const ATTRIBUTES = ['aria-label', 'placeholder', 'title'];
export const LANGS = { en: 'English', ru: 'Russian' };

// The browser lists languages by preference. People who read Russian often have Hebrew or another one first.
export const detectLang = languages => languages
  .map(tag => String(tag).toLowerCase().split('-')[0])
  .find(code => code in LANGS) || 'en';

const browserLanguages = () => globalThis.navigator?.languages || [globalThis.navigator?.language || ''];
const saved = localStorage.getItem(KEY);
export const lang = saved in LANGS ? saved : detectLang(browserLanguages());
export const otherLang = lang === 'ru' ? 'en' : 'ru';

export const t = (text, values = {}) => (lang === 'ru' && RU[text] || text)
  .replace(/\{(\w+)\}/g, (whole, name) => name in values ? values[name] : whole);

const translateInside = text => text.replace(/\S[\s\S]*\S|\S/, core => t(core));

export function translatePage(root) {
  if (lang === 'en') return;
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode;
    if (!node.parentElement.closest('.he, script, style')) node.data = translateInside(node.data);
  }
  for (const name of ATTRIBUTES) {
    for (const el of root.querySelectorAll(`[${name}]`)) el.setAttribute(name, t(el.getAttribute(name)));
  }
}

export function switchLang() {
  localStorage.setItem(KEY, otherLang);
  location.reload();
}

export const langButton = () => `<button class="lang" data-switch-lang lang="${otherLang}" aria-label="${otherLang === 'ru' ? 'Переключить на русский' : 'Switch to English'}">${otherLang.toUpperCase()}</button>`;
