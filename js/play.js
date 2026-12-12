import { chatJson } from './api.js';
import { Recorder, toWav, toBase64, micHelp, micSupported } from './audio.js';
import { checkRound } from './check.js';
import { activeDeck, loadBuiltIn, meaningOf } from './deck.js';
import { dealPrompt } from './prompts.js';
import { db, settings, setSetting, persist, markDealt, fillWord, addRound, removeItem } from './store.js';
import { dueWords, pickWord, review, level, totals } from './srs.js';
import { stopSpeaking } from './tts.js';
import { t } from './i18n.js';
import { recordRound, recordResult } from './history.js';
import { strip, uid } from './text.js';
import { newDebug } from './debug.js';
import { fixPair, transcriptBlock } from './views.js';
import { $, esc, clock, duration, speaker, hebrew, saveButton, flagButton, toast, confetti, openDialog, restartAnimation } from './ui.js';

const MAX_SECS = 600;
const CAP_WARNING_SECS = 60;
const MIN_KEEP_SECS = 3;
const RING = 282.7;
const CARD_KEY = 'shotef.card';
const LIFE_KEY = 'shotef.life';

let card, round, take, starting = false, onProgress = () => {};

const readCard = () => { try { return JSON.parse(localStorage.getItem(CARD_KEY)); } catch { return null; } };
const saveCard = () => localStorage.setItem(CARD_KEY, JSON.stringify(card));
const lifeline = () => db.phrases.find(p => p.id === localStorage.getItem(LIFE_KEY));
const showError = message => { $('err').textContent = message || ''; };

function showFace(name) {
  for (const face of ['faceEmpty', 'faceWord', 'faceRun']) $(face).hidden = face !== name;
}

function showResult(html) {
  $('result').hidden = !html;
  $('result').innerHTML = html || '';
}

async function deal() {
  showError();
  showResult();
  dropTake();
  let word;
  try {
    word = pickWord(await activeDeck(), db);
  } catch {
    showError(t('Couldn’t load the word deck. Check your connection and try again.'));
    return;
  }
  card = {
    he: word.he, en: word.en, ex: word.ex || '', helpers: [], spark: '',
    review: dueWords(db.words, 3).map(({ id, he, en }) => ({ id, he, en })),
  };
  markDealt(card.he).catch(e => toast(e.message));
  saveCard();
  renderCard();
  restartAnimation($('card'), 'deal');
}

async function getHelp() {
  const dealt = card;
  if (!dealt || dealt.loading) return;
  showError();
  dealt.loading = true;
  renderCard();
  try {
    const r = await chatJson({
      model: settings.dealModel, prompt: dealPrompt(dealt), maxTokens: 1500, fast: true,
      valid: x => Array.isArray(x.helpers),
    });
    dealt.helpers = r.helpers
      .map(h => ({ he: strip(h?.he), en: strip(h?.en) }))
      .filter(h => h.he && h.he !== dealt.he)
      .slice(0, 2);
    dealt.spark = strip(r.spark);
    if (!dealt.en || !dealt.ex) {
      dealt.en ||= strip(r.en);
      dealt.ex ||= strip(r.ex);
      fillWord(dealt.he, dealt).catch(e => toast(e.message));
    }
  } catch (e) {
    if (card === dealt) showError(`${t('No helper words this time.')} ${e.message}`);
  }
  dealt.loading = false;
  if (card !== dealt) return;
  saveCard();
  renderCard();
}

const chip = (word, isReview, hit) => `<div class="chip${isReview ? ' rev' : ''}${hit ? ' hit' : ''}">${hebrew(word.he, 'b')}<small>${esc(meaningOf(word))}</small>${speaker(word.he)}${isReview ? '' : saveButton('word', word)}</div>`;

function renderCard(used = []) {
  if (round) return;
  if (!card) {
    showFace('faceEmpty');
    return;
  }
  showFace('faceWord');
  card.en = meaningOf(card);
  if ($('word').textContent !== card.he) showMeaning(false);
  else if ($('mean').dataset.open) showMeaning(true);
  $('word').textContent = card.he;
  $('word').dataset.say = card.he;
  $('word').classList.toggle('long', card.he.length > 8);
  $('saveWord').innerHTML = saveButton('word', card);
  $('sayWord').innerHTML = speaker(card.he);
  $('example').innerHTML = card.ex ? hebrew(card.ex) + speaker(card.ex) : '';
  $('spark').classList.toggle('waiting', !!card.loading);
  $('spark').innerHTML = card.loading ? '<span class="spin"></span>' + t('Finding helper words…')
    : card.spark ? hebrew(card.spark) + speaker(card.spark)
    : card.helpers.length ? ''
    : `<button class="link" data-act="help">${t(card.en ? 'Get helper words' : 'Get the meaning and helper words')}</button>`;
  $('chips').innerHTML = card.helpers.map(w => chip(w, false, used.includes(w.he))).join('')
    + card.review.map(w => chip(w, true, used.includes(w.he))).join('');
  $('setup').hidden = false;
}

function showMeaning(open) {
  $('mean').dataset.open = open ? '1' : '';
  $('mean').textContent = open ? card.en || t('No meaning yet') : t('Show meaning');
}

function renderDurations() {
  const hardcore = settings.duration === 300;
  for (const b of $('durations').children) b.setAttribute('aria-pressed', Number(b.dataset.s) === settings.duration);
  $('hcNote').hidden = !hardcore;
  $('go').classList.toggle('hc', hardcore);
  $('goLabel').textContent = t(hardcore ? 'Go hardcore' : 'Start talking');
}

export function renderLifelines() {
  const chosen = lifeline()?.id;
  $('lifelines').hidden = !db.phrases.length;
  $('rail').innerHTML = [...db.phrases].reverse().map(p => `<button data-life="${esc(p.id)}" aria-pressed="${p.id === chosen}"><b class="he" lang="he">${esc(p.he)}</b><small>${esc(p.en)}</small></button>`).join('');
}

function setMeter(value) {
  [...$('meter').children].forEach((bar, i) => {
    const weight = 1 - Math.abs(i - 3) * 0.2;
    bar.style.transform = `scaleY(${Math.max(0.12, Math.min(1, value * weight * 1.4))})`;
  });
}

async function startRound(typed) {
  if (!card || round || starting) return;
  showError();
  stopSpeaking();
  let recorder;
  if (!typed) {
    if (!micSupported()) {
      showError(window.isSecureContext ? t('This browser can’t record audio. Type instead.') : micHelp());
      return;
    }
    starting = true;
    $('go').disabled = true;
    recorder = new Recorder();
    try {
      await recorder.start({
        onLevel: setMeter,
        onSilence: silent => { $('micState').textContent = silent ? t('I can’t hear you. Is the mic covered?') : ''; },
        onInterrupted: () => endRound('lost'),
      });
    } catch (e) {
      showError(micHelp(e));
      return;
    } finally {
      starting = false;
      $('go').disabled = false;
    }
  }
  dropTake();
  showResult();
  const life = lifeline();
  round = { typed, recorder, life, secs: settings.duration, startedAt: Date.now() };
  $('runWord').textContent = card.he;
  $('runLife').hidden = !life;
  $('runLife').textContent = life?.he || '';
  $('meter').hidden = typed;
  $('typed').hidden = !typed;
  $('typed').value = '';
  $('micState').textContent = '';
  $('doneBtn').hidden = true;
  $('stopBtn').hidden = false;
  $('timer').classList.remove('over', 'end');
  $('setup').hidden = true;
  $('nav').classList.add('locked');
  setMeter(0);
  showFace('faceRun');
  restartAnimation($('card'), 'deal');
  if (typed) $('typed').focus();
  round.timer = setInterval(tick, 200);
  tick();
  if (document.hidden && !typed) endRound('left');
}

const elapsed = () => (Date.now() - round.startedAt) / 1000;

function tick() {
  const spent = elapsed();
  if (spent >= MAX_SECS) {
    endRound('cap');
    return;
  }
  const left = round.secs - spent;
  if (left > 0) {
    $('clock').textContent = clock(Math.ceil(left));
    $('ring').style.strokeDashoffset = RING * (1 - left / round.secs);
    $('timer').classList.toggle('end', left <= 10);
    $('clockSub').textContent = '';
    return;
  }
  $('timer').classList.remove('end');
  $('timer').classList.add('over');
  $('ring').style.strokeDashoffset = 0;
  $('clock').textContent = `+${clock(-left)}`;
  const untilCap = MAX_SECS - spent;
  $('clockSub').textContent = untilCap <= CAP_WARNING_SECS ? t('stops in {n}', { n: Math.ceil(untilCap) }) : t('finish your thought');
  $('doneBtn').hidden = false;
  $('stopBtn').hidden = true;
}

function dropTake() {
  take = null;
}

async function endRound(reason) {
  if (!round) return;
  const ended = round;
  const secs = Math.min(MAX_SECS, Math.max(1, Math.round(elapsed())));
  clearInterval(ended.timer);
  round = null;
  $('nav').classList.remove('locked');
  const mine = take = { card, secs, life: ended.life };
  renderCard();
  $('setup').hidden = true;

  if (ended.typed) {
    take.typed = strip($('typed').value);
    if (!take.typed) {
      discard();
      showError(t('Nothing was typed, so there’s nothing to check.'));
      return;
    }
  } else {
    showResult(`<p class="center"><span class="spin"></span>${t('Saving your recording…')}</p>`);
    const blob = await ended.recorder.stop();
    if (take !== mine) return;
    take.blob = blob;
    if (!blob.size) {
      discard();
      showError(t('Nothing was recorded. Try again.'));
      return;
    }
  }
  if (secs < MIN_KEEP_SECS) {
    discard();
    return;
  }
  if (!ended.recorder?.heardNothing) await countRound(mine);
  if (take !== mine) return;
  if (ended.recorder?.heardNothing) askAboutTake(t('That recording sounds silent. The mic may have been muted or covered.'));
  else if (reason === 'left') askAboutTake(t('You left the app, so the round stopped at {time}. What you said up to there is safe.', { time: clock(secs) }));
  else if (reason === 'lost') askAboutTake(t('The mic was interrupted at {time}. What you said up to there is safe.', { time: clock(secs) }));
  else if (reason === 'cap') askAboutTake(t('That’s 10 minutes, the most one round can be. Nicely done.'));
  else askAboutTake(t(ended.typed ? 'Done! You wrote for {time}.' : 'Done! You talked for {time}.', { time: duration(secs) }));
}

const takeActions = label => `<div class="row actions"><button class="btn" data-act="check">${label}</button><button class="btn ghost" data-act="discard">${t('Throw it away')}</button></div>`;

function askAboutTake(message) {
  showResult(`<p class="center">${esc(message)}</p>${takeActions(t('Analyze'))}<p class="note center">${t('Nothing is sent until you press Analyze.')}</p>`);
}

function discard() {
  dropTake();
  showResult();
  $('setup').hidden = !card;
}

function editTake() {
  const mine = take;
  if (!mine?.result) return;
  const dialog = openDialog(`
    <h2>What you really said</h2>
    <p>Put your words back the way you said them, mistakes included. Then analyze again.</p>
    <textarea class="he" lang="he" dir="auto" spellcheck="false" autocorrect="off" aria-label="What you said"></textarea>
    <div class="row"><button class="btn" id="recheck">Analyze again</button><button class="btn ghost" id="cancelEdit">Cancel</button></div>`, { dismissable: false });
  const field = dialog.querySelector('textarea');
  field.value = mine.result.transcript;
  dialog.querySelector('#cancelEdit').onclick = () => dialog.close();
  dialog.querySelector('#recheck').onclick = () => {
    const text = strip(field.value);
    if (!text) return;
    mine.edited = text;
    dialog.close();
    check();
  };
}

async function check() {
  if (!take || take.checking) return;
  const mine = take;
  mine.checking = true;
  showError();
  showResult(`<p class="center"><span class="spin"></span>${t('Analyzing…')}</p>`);
  const debug = newDebug({
    word: mine.card.he, secs: mine.secs, typed: !!mine.typed,
    models: { check: settings.checkModel, verify: settings.verify ? settings.verifyModel || settings.checkModel : 'off' },
  });
  try {
    let audio;
    if (!mine.typed && !mine.edited) {
      const wav = await toWav(mine.blob).catch(() => { throw new Error(t('This browser couldn’t read the recording back.')); });
      debug.audio = { format: 'wav 16 kHz mono 16-bit', seconds: wav.seconds, bytes: wav.blob.size, recordedAs: wav.sourceType, recordedBytes: wav.sourceBytes };
      audio = { data: await toBase64(wav.blob), format: 'wav' };
    }
    const result = await checkRound({ card: mine.card, secs: mine.secs, lifeline: mine.life?.he, audio, typed: mine.typed, edited: mine.edited, settings, debug });
    if (take !== mine) return;
    if (!result.transcript) askAboutTake(t('I couldn’t make out any speech in that recording.'));
    else await finish(mine, result);
  } catch (e) {
    debug.error = e.detail || e.message;
    if (take !== mine) return;
    showResult(`<p class="center">${esc(e.message)}</p>${takeActions(t('Try again'))}`);
  } finally {
    mine.checking = false;
  }
}

function reviewWords({ card: played }, result) {
  const missed = new Set(result.fixes.map(f => f.word));
  const now = Date.now();
  for (const word of db.words) {
    const wasReview = played.review.some(w => w.id === word.id);
    const wasUsed = result.used.includes(word.he);
    if (missed.has(word.he)) review(word, false, now);
    else if (wasReview || wasUsed) review(word, wasUsed, now);
  }
}

// Talking counts as practice whether or not the round gets analyzed.
async function countRound(done) {
  if (done.counted) return;
  done.counted = true;
  const before = level(totals(db.profile).secs).index;
  done.historyId = recordRound(done);
  await addRound({ word: done.card.he, secs: done.secs }).catch(e => toast(e.message));
  const now = level(totals(db.profile).secs);
  if (now.index > before) {
    done.newLevel = t(now.name);
    confetti();
  }
  restartAnimation($('streakBox'), 'bump');
  onProgress();
}

async function finish(done, result) {
  await countRound(done);
  if (!done.reviewed) {
    done.reviewed = true;
    reviewWords(done, result);
    if (result.lifelineUsed) done.life.uses++;
  }
  recordResult(done.historyId, result);
  await persist('words', 'phrases').catch(e => toast(e.message));
  renderResult(done, result);
  renderCard(result.used);
}

const answerItem = a => `<div class="fix"><div class="body"><div class="why">${esc(a.asked)}</div>${hebrew(a.he, 'b')}<div class="why">${esc(a.en)}</div>${a.example ? `<p class="he example-line" lang="he" dir="rtl">${esc(a.example)}</p>` : ''}<div class="why">${esc(a.note)}</div></div>${speaker(a.example || a.he)}${saveButton('word', a)}</div>`;
const upgradeItem = u => `<div class="fix"><div class="body"><div class="pair he" lang="he"><span>${esc(u.said)}</span> ← <ins data-say="${esc(u.better)}">${esc(u.better)}</ins></div><div class="why">${esc([u.en, u.why].filter(Boolean).join(' · '))}</div></div>${speaker(u.better)}${saveButton('word', { he: u.better, en: u.en })}</div>`;
const section = (title, items, render) => items.length ? `<h3>${t(title)}</h3><div class="list">${items.map(render).join('')}</div>` : '';

const VERIFY_NOTE = { failed: `<p class="note">${t('The double-check didn’t run this time, so treat these with care.')}</p>` };

function renderResult(done, r) {
  done.result = r;
  done.blob = null;
  showResult(`
    <div class="scoreline"><b>${duration(done.secs)}</b><span>${t(done.typed ? 'written' : 'talked')}${r.lifelineUsed ? ` · ${t('lifeline used')}` : ''}${done.newLevel ? ` · ${esc(t('new level: {name}', { name: done.newLevel }))}` : ''}</span>
      <span class="stars" role="img" aria-label="${t('Fluency {n} out of 5', { n: r.fluency })}">${'★'.repeat(r.fluency)}${'☆'.repeat(5 - r.fluency)}</span></div>
    <h3>${t(done.typed ? 'What you wrote' : 'What you said')}</h3>${transcriptBlock(r.transcript)}
    <button class="link edit" data-act="edit">${t(done.typed ? 'Edit the text' : 'Not what you said? Fix the text')}</button>
    ${r.praise ? `<p class="praise">${esc(r.praise)}</p>` : ''}
    ${r.tip ? `<div class="tip"><b>${t('Next time')}</b>${esc(r.tip)}</div>` : ''}
    ${section('Your questions, answered', r.answers, answerItem)}
    ${r.fixes.length ? `<h3>${t('Mistakes · tap + to remember')}</h3>${VERIFY_NOTE[r.verified] || ''}<div class="list">${r.fixes.map((f, i) => `
      <div class="fix"><div class="body">${fixPair(f)}<div class="why">${esc(f.why)}</div></div>${flagButton(i)}${speaker(f.better)}${saveButton('word', { he: f.word, en: f.en })}</div>`).join('')}</div>`
      : `<h3>${t('No clear mistakes')}</h3>`}
    ${section('Say it better', r.upgrades, upgradeItem)}
    ${r.phrase ? `<h3>${t('Lifeline · a phrase that keeps you talking')}</h3><div class="phrase"><div class="body">${hebrew(r.phrase.he, 'b')}<div class="why">${esc(r.phrase.en)}</div></div>${speaker(r.phrase.he)}${saveButton('phrase', r.phrase)}</div>` : ''}
    <div class="row actions"><button class="btn" data-act="again">${t('Same word again')}</button><button class="btn ghost" data-act="next">${t('Next word')}</button></div><button class="link today" data-act="history">${t('History and report')}</button>`);
  $('result').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

async function toggleFlag(button) {
  const { card: played, result } = take;
  const fix = result.fixes[Number(button.dataset.flag)];
  const existing = db.flags.find(f => f.id === button.dataset.flagId);
  try {
    if (existing) await removeItem('flags', existing.id);
    else {
      const flag = { id: uid(), at: Date.now(), word: played.he, fix, models: { check: settings.checkModel, verify: result.verified } };
      db.flags.push(flag);
      button.dataset.flagId = flag.id;
      await persist('flags');
    }
    button.setAttribute('aria-pressed', !existing);
    toast(t(existing ? 'Flag removed' : 'Flagged. You can find it in Settings.'));
  } catch (e) { toast(e.message); }
}

const ACTIONS = {
  check,
  edit: editTake,
  history: () => document.querySelector('[data-tab=history]').click(),
  discard,
  again: () => { scrollTo({ top: 0 }); startRound(!!take?.typed); },
  next: () => { scrollTo({ top: 0 }); deal(); },
};

export function initPlay(progressChanged) {
  onProgress = progressChanged;
  card = readCard();
  if (card) card.loading = false;
  $('dealBtn').onclick = deal;
  $('newWord').onclick = () => { if (!take?.checking) deal(); };
  $('mean').onclick = () => showMeaning(!$('mean').dataset.open);
  $('spark').onclick = e => { if (e.target.closest('[data-act=help]')) getHelp(); };
  $('durations').onclick = e => {
    const button = e.target.closest('[data-s]');
    if (!button) return;
    setSetting('duration', Number(button.dataset.s));
    renderDurations();
  };
  $('rail').onclick = e => {
    const id = e.target.closest('[data-life]')?.dataset.life;
    if (!id) return;
    if (lifeline()?.id === id) localStorage.removeItem(LIFE_KEY);
    else localStorage.setItem(LIFE_KEY, id);
    renderLifelines();
  };
  $('go').onclick = () => startRound(false);
  $('typeBtn').onclick = () => startRound(true);
  $('doneBtn').onclick = () => endRound('done');
  $('stopBtn').onclick = () => endRound('early');
  $('result').onclick = e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const flag = e.target.closest('[data-flag]');
    if (act) ACTIONS[act]();
    else if (flag) toggleFlag(flag);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && round && !round.typed) endRound('left');
  });
  addEventListener('beforeunload', e => { if (round || (take && !take.result)) e.preventDefault(); });
  renderDurations();
  renderLifelines();
  renderCard();
  loadBuiltIn().then(() => renderCard()).catch(() => {});
}
