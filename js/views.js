import { db, removeItem } from './store.js';
import { recall } from './srs.js';
import { $, esc, hebrew, speaker, removeButton, clock, toast } from './ui.js';

const newestFirst = (items, field) => [...items].sort((a, b) => b[field] - a[field]);
const when = time => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const emptyNote = text => `<p class="empty-note">${text}</p>`;

export const fixPair = fix => `<div class="pair he" lang="he"><s>${esc(fix.said)}</s> ← <ins data-say="${esc(fix.better)}">${esc(fix.better)}</ins></div>`;
export const transcriptBlock = text => `<div class="transcript"><p class="he" lang="he" dir="auto">${esc(text)}</p>${speaker(text)}</div>`;

export function renderWords() {
  $('phraseList').innerHTML = newestFirst(db.phrases, 'added').map(p => `<div class="item"><div class="body">${hebrew(p.he, 'b')}<div class="why">${esc(p.en)}${p.uses ? ` · used ${p.uses}×` : ''}</div></div>${speaker(p.he)}${removeButton('phrases', p.id)}</div>`).join('')
    || emptyNote('Tap + on a lifeline after a round to keep it here.');
  $('wordList').innerHTML = newestFirst(db.words, 'added').map(w => `<div class="item"><div class="body">${hebrew(w.he, 'b')}<div class="why">${esc(w.en)}<span class="strength" title="How fresh it is in your memory"><i style="width:${Math.round(recall(w) * 100)}%"></i></span></div></div>${speaker(w.he)}${removeButton('words', w.id)}</div>`).join('')
    || emptyNote('Tap + on any word to remember it. Saved words come back as review words right before you’d forget them.');
}

function historyItem(s) {
  const fixes = s.fixes.map(f => `<div class="item"><div class="body">${fixPair(f)}<div class="why">${esc(f.why)}</div></div>${speaker(f.better)}</div>`).join('');
  const phrase = s.phrase ? `<div class="item"><div class="body"><div class="why">Lifeline · ${esc(s.phrase.en)}</div>${hebrew(s.phrase.he, 'b')}</div>${speaker(s.phrase.he)}</div>` : '';
  const details = (s.transcript ? transcriptBlock(s.transcript) : '') + fixes + phrase;
  return `<details class="fold">
    <summary><span class="hw he" lang="he">${esc(s.word)}</span><span class="note">${when(s.at)} · ${clock(s.talked)}${s.fluency ? ` · ${'★'.repeat(s.fluency)}` : ''}</span></summary>
    ${details || '<p class="note">Nothing else was saved for this round.</p>'}
  </details>`;
}

export function renderHistory() {
  $('historyList').innerHTML = newestFirst(db.sessions, 'at').map(historyItem).join('') || emptyNote('Your past rounds show up here.');
}

export function renderFlags() {
  $('flagCount').textContent = `(${db.flags.length})`;
  $('flagList').innerHTML = newestFirst(db.flags, 'at').map(f => `<div class="item"><div class="body">${fixPair(f.fix || {})}<div class="why">${esc(f.fix?.why)}</div><div class="why he" lang="he" dir="auto">${esc(f.transcript)}</div></div>${removeButton('flags', f.id)}</div>`).join('')
    || emptyNote('Tap the flag on a fix that looks wrong to collect it here.');
}

export function initViews(onChange) {
  document.addEventListener('click', async e => {
    const button = e.target.closest('[data-remove]');
    if (!button) return;
    await removeItem(button.dataset.remove, button.dataset.id).catch(err => toast(err.message));
    renderWords();
    renderFlags();
    onChange();
  });
}
