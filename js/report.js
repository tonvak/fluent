import { dayKey } from './srs.js';
import { uid } from './text.js';
import { lang, t } from './i18n.js';
import { $, esc, duration, toast } from './ui.js';

const KEY = 'shotef.today';

// Holds today's rounds only, with the corrections but never the transcript.
export function todaysRounds() {
  try {
    const { day, rounds } = JSON.parse(localStorage.getItem(KEY));
    if (day === dayKey()) return rounds;
  } catch { /* nothing yet */ }
  localStorage.removeItem(KEY);
  return [];
}

function store(rounds) {
  try { localStorage.setItem(KEY, JSON.stringify({ day: dayKey(), rounds })); } catch { /* the report is optional */ }
}

export function reportRound({ card, secs, typed }) {
  const round = { id: uid(), he: card.he, en: card.en, secs, typed: !!typed };
  store([...todaysRounds(), round]);
  return round.id;
}

export function reportResult(id, { fluency, fixes, upgrades, answers }) {
  const result = {
    fluency,
    fixes: fixes.map(({ said, better, why }) => ({ said, better, why })),
    upgrades: upgrades.map(({ said, better, why }) => ({ said, better, why })),
    answers: answers.map(({ asked, he, en }) => ({ asked, he, en })),
  };
  store(todaysRounds().map(round => round.id === id ? { ...round, result } : round));
}

const change = ({ said, better, why }) => `   ${said} ← ${better}${why ? ` (${why})` : ''}`;
const answer = ({ asked, he, en }) => `   ${[asked, he, en].filter(Boolean).join(' — ')}`;
const block = (title, items, line) => items.length ? [`   ${t(title)}`, ...items.map(line)] : [];

function roundLines({ he, en, secs, typed, result }, i) {
  const facts = [duration(secs), typed && t('typed'), result ? t('fluency {n}/5', { n: result.fluency }) : t('not analyzed')];
  const head = `${i + 1}. ${he}${en ? ` (${en})` : ''} · ${facts.filter(Boolean).join(' · ')}`;
  if (!result) return [head];
  return [
    head,
    ...(result.fixes.length ? block('Mistakes:', result.fixes, change) : [`   ${t('no clear mistakes')}`]),
    ...block('Better phrasing:', result.upgrades, change),
    ...block('Questions and missing words:', result.answers, answer),
  ];
}

export function reportText(rounds, now = new Date()) {
  const date = now.toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const summary = t('Words: {words} · Rounds: {rounds} · Time: {time}', {
    words: new Set(rounds.map(r => r.he)).size,
    rounds: rounds.length,
    time: duration(rounds.reduce((sum, r) => sum + r.secs, 0)),
  });
  return [
    t('Hebrew speaking practice, {date}', { date }), summary, '',
    ...rounds.flatMap((round, i) => [...roundLines(round, i), '']),
    ...(rounds.some(r => r.result) ? [t('Corrections were made by AI and may be wrong.')] : []),
  ].join('\n').trim();
}

const status = ({ result }) => !result ? t('not analyzed')
  : result.fixes.length ? t('mistakes: {n}', { n: result.fixes.length }) : t('no clear mistakes');

export function renderReport() {
  const rounds = todaysRounds();
  $('copyReport').hidden = !rounds.length;
  $('reportNote').textContent = rounds.length
    ? `${t('For a teacher, for example. Pick the words to include.')} ${t('Kept only until the end of the day, without the full text of what you said.')}`
    : t('Rounds you play today show up here. They’re deleted when a new day starts, and the full text of what you said is never saved.');
  $('reportList').innerHTML = rounds.map(r => `<label class="item pick"><input type="checkbox" value="${esc(r.id)}" checked><span class="body"><b class="he" lang="he">${esc(r.he)}</b><span class="why">${esc(`${duration(r.secs)} · ${status(r)}`)}</span></span></label>`).join('');
}

async function copyReport() {
  const picked = new Set([...$('reportList').querySelectorAll('input:checked')].map(input => input.value));
  const rounds = todaysRounds().filter(r => picked.has(r.id));
  if (!rounds.length) {
    toast(t('Pick at least one word.'));
    return;
  }
  try {
    await navigator.clipboard.writeText(reportText(rounds));
    toast(t('Report copied'));
  } catch { toast(t('Couldn’t copy. Try again.')); }
}

export function initReport() {
  todaysRounds();
  $('copyReport').onclick = copyReport;
}
