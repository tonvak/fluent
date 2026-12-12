import { db, settings, setSetting, setMine, findWord } from './store.js';
import { recall, totals } from './srs.js';
import { loadBuiltIn, parseList, listText } from './deck.js';
import { t } from './i18n.js';
import { $, esc, hebrew, speaker, removeButton, openDialog, toast } from './ui.js';

function statusOf({ he }, counts) {
  const rounds = counts.get(he);
  const saved = findWord(he);
  return [
    rounds ? t('practiced {n}×', { n: rounds }) : t('new'),
    saved && t('saved, {n}% fresh', { n: Math.round(recall(saved) * 100) }),
  ].filter(Boolean).join(' · ');
}

const progress = (words, counts) => t('{done} of {all} practiced', { done: words.filter(w => counts.has(w.he)).length, all: words.length });

export async function renderMyList() {
  const counts = totals(db.profile).practiced;
  const { mine } = db;
  const source = mine.length ? settings.deckSource : 'builtin';
  for (const b of $('sources').children) b.setAttribute('aria-pressed', b.dataset.source === source);
  $('editList').textContent = t(mine.length ? 'Edit my list' : 'Paste my words');
  $('mineFold').hidden = !mine.length;
  $('mineCount').textContent = progress(mine, counts);
  $('mineList').innerHTML = mine.map(w => `<div class="item"><div class="body">${hebrew(w.he, 'b')}<div class="why">${w.en ? `${esc(w.en)} · ` : ''}${statusOf(w, counts)}</div></div>${speaker(w.he)}${removeButton('mine', w.id)}</div>`).join('');
  const builtIn = await loadBuiltIn().catch(() => null);
  $('sourceNote').textContent = builtIn ? t('Built-in: {progress}.', { progress: progress(builtIn, counts) }) : '';
}

function editList() {
  const dialog = openDialog(`
    <h2>My words</h2>
    <p>One word or phrase per line. Add a meaning after a dash if you want, like this:</p>
    <p class="he center" lang="he" dir="rtl">פדיחה - ${t('embarrassing moment')}</p>
    <p>For anything missing, tap “Get the meaning and helper words” when the word comes up.</p>
    <textarea class="he wordlist" lang="he" dir="rtl" spellcheck="false" autocapitalize="off" aria-label="My words"></textarea>
    <p class="note" id="listStatus" role="status"></p>
    <p class="note">Editing or removing a word never resets its progress.</p>
    <div class="row"><button class="btn" id="saveList">Save</button><button class="btn ghost" id="cancelList">Cancel</button></div>`, { dismissable: false });
  const field = dialog.querySelector('textarea');
  const showCount = () => {
    const { words, skipped } = parseList(field.value);
    const names = skipped.slice(0, 3).map(s => `“${s.slice(0, 30)}”`).join(', ');
    dialog.querySelector('#listStatus').textContent = t('Words: {n}', { n: words.length })
      + (skipped.length ? `. ${t('Left out {n} with no Hebrew or too long: {names}', { n: skipped.length, names: names + (skipped.length > 3 ? '…' : '') })}` : '');
  };
  field.value = listText(db.mine);
  field.oninput = showCount;
  showCount();
  dialog.querySelector('#cancelList').onclick = () => dialog.close();
  dialog.querySelector('#saveList').onclick = async () => {
    const { words } = parseList(field.value, db.mine);
    const isFirstList = !db.mine.length && words.length;
    try {
      await setMine(words);
    } catch (e) {
      toast(e.message);
      return;
    }
    if (isFirstList && settings.deckSource === 'builtin') setSetting('deckSource', 'mine');
    dialog.close();
    toast(t('Saved. Words: {n}', { n: words.length }) + (isFirstList ? `. ${t('Dealing from your list now.')}` : ''));
    renderMyList();
  };
}

export function initMyList() {
  $('editList').onclick = editList;
  $('sources').onclick = e => {
    const source = e.target.closest('[data-source]')?.dataset.source;
    if (!source) return;
    if (source !== 'builtin' && !db.mine.length) {
      editList();
      return;
    }
    setSetting('deckSource', source);
    renderMyList();
  };
}
