import { db, settings, persist } from './store.js';
import { dayKey } from './srs.js';
import { uid } from './text.js';
import { lang, t } from './i18n.js';
import { fixPair, transcriptBlock } from './views.js';
import { $, esc, duration, hebrew, removeButton, toast } from './ui.js';

const PAGE_SIZE = 100;
const OLD_REPORT = 'shotef.today';

const picked = new Set();
let shown = PAGE_SIZE;

const save = () => persist('history').catch(e => toast(e.message));
const sameDay = (a, b) => dayKey(a) === dayKey(b);
const oldestFirst = rounds => [...rounds].sort((a, b) => a.at - b.at);
const dateText = time => new Date(time).toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export function recordRound({ card, secs, typed }) {
  const round = { id: uid(), at: Date.now(), he: card.he, en: card.en, secs, typed: !!typed, text: settings.keepText && typed || '' };
  db.history.push(round);
  picked.add(round.id);
  save();
  return round.id;
}

export function recordResult(id, { transcript, fluency, fixes, upgrades, answers }) {
  const round = db.history.find(r => r.id === id);
  if (!round) return;
  round.text = settings.keepText ? transcript : '';
  round.result = {
    fluency,
    fixes: fixes.map(({ said, better, why }) => ({ said, better, why })),
    upgrades: upgrades.map(({ said, better, why }) => ({ said, better, why })),
    answers: answers.map(({ asked, he, en, note }) => ({ asked, he, en, note })),
  };
  save();
}

export const hasTexts = () => db.history.some(r => r.text);

export function deleteTexts() {
  for (const round of db.history) round.text = '';
  return persist('history');
}

const change = ({ said, better, why }) => `   ${said} ← ${better}${why ? ` (${why})` : ''}`;
const answer = ({ asked, he, en }) => `   ${[asked, he, en].filter(Boolean).join(' — ')}`;
const block = (title, items, line) => items.length ? [`   ${t(title)}`, ...items.map(line)] : [];

function facts({ secs, typed, result }) {
  return [duration(secs), typed && t('typed'), result ? t('fluency {n}/5', { n: result.fluency }) : t('not analyzed')].filter(Boolean);
}

function roundLines(round, i, { withText, withDate }) {
  const { he, en, text, result, at } = round;
  return [
    `${i + 1}. ${he}${en ? ` (${en})` : ''} · ${[withDate && dateText(at), ...facts(round)].filter(Boolean).join(' · ')}`,
    ...(withText && text ? [`   ${t('What was said:')}`, `   ${text}`] : []),
    ...(!result ? [] : [
      ...(result.fixes.length ? block('Mistakes:', result.fixes, change) : [`   ${t('no clear mistakes')}`]),
      ...block('Better phrasing:', result.upgrades, change),
      ...block('Questions and missing words:', result.answers, answer),
    ]),
  ];
}

export function reportText(chosen, withText) {
  const rounds = oldestFirst(chosen);
  const first = rounds[0].at, last = rounds[rounds.length - 1].at;
  const withDate = !sameDay(first, last);
  const summary = t('Words: {words} · Rounds: {rounds} · Time: {time}', {
    words: new Set(rounds.map(r => r.he)).size,
    rounds: rounds.length,
    time: duration(rounds.reduce((sum, r) => sum + r.secs, 0)),
  });
  return [
    t('Hebrew speaking practice, {date}', { date: withDate ? `${dateText(first)} – ${dateText(last)}` : dateText(first) }), summary, '',
    ...rounds.flatMap((round, i) => [...roundLines(round, i, { withText, withDate }), '']),
    ...(rounds.some(r => r.result) ? [t('Corrections were made by AI and may be wrong.')] : []),
  ].join('\n').trim();
}

const fixLine = fix => `<div class="change">${fixPair(fix)}<div class="why">${esc(fix.why)}</div></div>`;
const answerLine = a => `<div class="change"><div class="why">${esc(a.asked)}</div>${hebrew(a.he, 'b')}<div class="why">${esc([a.en, a.note].filter(Boolean).join(' · '))}</div></div>`;
const section = (title, items, line) => items.length ? `<h4>${t(title)}</h4>${items.map(line).join('')}` : '';

function entry(round) {
  const { id, he, text, result } = round;
  const more = (text ? `<h4>${t(round.typed ? 'What you wrote' : 'What you said')}</h4>${transcriptBlock(text)}` : '')
    + (result ? section('Say it better', result.upgrades, fixLine) + section('Your questions, answered', result.answers, answerLine) : '');
  return `<article class="entry">
    <div class="entryhead"><label class="pick"><input type="checkbox" value="${esc(id)}"${picked.has(id) ? ' checked' : ''}><span class="body"><b class="he" lang="he">${esc(he)}</b><span class="why">${esc(facts(round).join(' · '))}</span></span></label>${removeButton('history', id)}</div>
    ${!result ? '' : result.fixes.length ? result.fixes.map(fixLine).join('') : `<p class="note">${t('No clear mistakes')}</p>`}
    ${more && `<details class="fold"><summary>${t(text ? 'Text and suggestions' : 'Suggestions')}</summary>${more}</details>`}
  </article>`;
}

function dayBlock(rounds) {
  const total = duration(rounds.reduce((sum, r) => sum + r.secs, 0));
  return `<section class="day"><label class="pick dayhead"><input type="checkbox" data-day="${dayKey(rounds[0].at)}"><span><b>${esc(dateText(rounds[0].at))}</b> <span class="why">${esc(`${t('rounds: {n}', { n: rounds.length })} · ${total}`)}</span></span></label>
    <div class="entries">${rounds.map(entry).join('')}</div></section>`;
}

const chosenRounds = () => db.history.filter(r => picked.has(r.id));

function showPicks() {
  const chosen = chosenRounds();
  $('copyReport').textContent = t('Copy report ({n})', { n: chosen.length });
  $('copyReport').disabled = !chosen.length;
  $('withTextField').hidden = !chosen.some(r => r.text);
  for (const box of $('historyList').querySelectorAll('input[value]')) box.checked = picked.has(box.value);
  for (const box of $('historyList').querySelectorAll('[data-day]')) {
    const rounds = db.history.filter(r => dayKey(r.at) === box.dataset.day);
    const count = rounds.filter(r => picked.has(r.id)).length;
    box.checked = count === rounds.length;
    box.indeterminate = count > 0 && count < rounds.length;
  }
}

export function renderHistory() {
  const rounds = oldestFirst(db.history).reverse();
  const days = Map.groupBy ? Map.groupBy(rounds.slice(0, shown), r => dayKey(r.at)) : rounds.slice(0, shown).reduce((all, r) => all.set(dayKey(r.at), [...(all.get(dayKey(r.at)) || []), r]), new Map());
  $('reportBar').hidden = !rounds.length;
  $('historyNote').textContent = rounds.length
    ? t('Tick the rounds to include, then copy the report, for example for a teacher.')
    : t('Your rounds show up here with their mistakes and corrections.');
  $('historyList').innerHTML = [...days.values()].map(dayBlock).join('');
  $('olderBtn').hidden = rounds.length <= shown;
  showPicks();
}

async function copyReport() {
  try {
    await navigator.clipboard.writeText(reportText(chosenRounds(), $('withText').checked));
    toast(t('Report copied'));
  } catch { toast(t('Couldn’t copy. Try again.')); }
}

// The first version of the report kept today's rounds in localStorage.
function moveOldReport() {
  try {
    const { rounds } = JSON.parse(localStorage.getItem(OLD_REPORT));
    for (const round of rounds) db.history.push({ at: Date.now(), text: '', ...round });
    save();
  } catch { /* nothing to move */ }
  localStorage.removeItem(OLD_REPORT);
}

export function initHistory() {
  moveOldReport();
  for (const round of db.history) if (sameDay(round.at, Date.now())) picked.add(round.id);
  $('copyReport').onclick = copyReport;
  $('olderBtn').onclick = () => {
    shown += PAGE_SIZE;
    renderHistory();
  };
  $('historyList').onchange = e => {
    const { day } = e.target.dataset;
    const ids = day ? db.history.filter(r => dayKey(r.at) === day).map(r => r.id) : [e.target.value];
    ids.forEach(id => e.target.checked ? picked.add(id) : picked.delete(id));
    showPicks();
  };
}
