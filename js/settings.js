import { getKey, setKey, hasKey, keyInfo, testKey, loadCatalog, getCatalog, findTtsModel } from './api.js';
import { db, settings, setSetting, exportData, parseBackup, importData, deleteEverything } from './store.js';
import { dayKey, totals } from './srs.js';
import { sayWith, clearClips, stopSpeaking } from './tts.js';
import { hasTexts, deleteTexts } from './history.js';
import { renderFlags } from './views.js';
import { renderDebug } from './debug.js';
import { t } from './i18n.js';
import { $, esc, duration, toast, openDialog, choose } from './ui.js';

const SAMPLE = 'אתמול נתקעתי בפקק של שעה בדרך לעבודה';

// Checked against each provider's published language list; OpenRouter doesn't expose languages per model.
const SPEAKS_HEBREW = /^(google\/gemini-.*-tts|elevenlabs\/eleven-v[34]|speechify\/simba-3\.5|fish-audio\/s2)/;
const VOICES_TO_COMPARE = [
  ['google/gemini-3.8-flash-tts', ['Kore', 'Leda', 'Puck', 'Charon']],
  ['google/gemini-3.8-flash-lite-tts', ['Kore', 'Puck']],
  ['elevenlabs/eleven-v4', ['sarah', 'george']],
  ['elevenlabs/eleven-v4-turbo', ['sarah', 'george']],
  ['elevenlabs/eleven-v3', ['sarah', 'george']],
  ['speechify/simba-3.5', ['geffen_32']],
];
const PREFERRED_VOICES = ['Kore', 'sarah', 'geffen_32'];

const isGeminiFlash = id => /^~?google\/gemini-[\w.]*-?flash(-lite)?(-latest)?$/.test(id);
const isClaude = id => /^~?anthropic\/claude-(sonnet|haiku|opus)/.test(id);

const options = (models, current) => models.map(m => `<option value="${esc(m.id)}"${m.id === current ? ' selected' : ''}>${esc(m.name)}</option>`).join('');

function fillModels(select, models, isSuggested, first = '') {
  const current = settings[select.dataset.setting];
  const suggested = models.filter(m => isSuggested(m.id));
  const rest = models.filter(m => !isSuggested(m.id)).sort((a, b) => a.name.localeCompare(b.name));
  const missing = current && !models.some(m => m.id === current);
  select.innerHTML = first
    + (missing ? `<option value="${esc(current)}" selected>${esc(current)}</option>` : '')
    + `<optgroup label="${t('Suggested')}">${options(suggested, current)}</optgroup><optgroup label="${t('All')}">${options(rest, current)}</optgroup>`;
  if (!current) select.value = '';
}

const field = name => document.querySelector(`[data-setting="${name}"]`);

function renderModels() {
  const { chat = [], tts = [] } = getCatalog() || {};
  fillModels(field('dealModel'), chat, isGeminiFlash);
  fillModels(field('checkModel'), chat.filter(m => m.audio), isGeminiFlash);
  fillModels(field('verifyModel'), chat, id => isGeminiFlash(id) || isClaude(id), `<option value="">${t('Same as listening model')}</option>`);
  fillModels(field('ttsModel'), tts, id => SPEAKS_HEBREW.test(id));
  field('ttsModel').querySelector('optgroup').label = t('Speaks Hebrew');
  field('ttsModel').querySelector('optgroup:last-child').label = t('Hebrew not confirmed');
  $('verifyField').hidden = !settings.verify;
  renderVoices();
}

function renderVoices() {
  const voices = findTtsModel(settings.ttsModel)?.voices || [];
  const listed = voices.length > 0;
  $('voiceSelect').hidden = !listed;
  $('voiceText').hidden = listed;
  $('voiceText').value = settings.ttsVoice;
  $('voiceSelect').innerHTML = (voices.includes(settings.ttsVoice) ? voices : [settings.ttsVoice, ...voices])
    .map(v => `<option${v === settings.ttsVoice ? ' selected' : ''}>${esc(v)}</option>`).join('');
}

// Model names get retired. If a default disappears, move to the newest equivalent instead of failing every round.
function replaceRetiredModels() {
  const { chat, tts } = getCatalog();
  const newest = models => models.sort((a, b) => b.created - a.created)[0]?.id;
  for (const name of ['dealModel', 'checkModel']) {
    if (chat.some(m => m.id === settings[name])) continue;
    const next = newest(chat.filter(m => isGeminiFlash(m.id) && m.audio));
    if (next) setSetting(name, next);
  }
  if (settings.verifyModel && !chat.some(m => m.id === settings.verifyModel)) setSetting('verifyModel', '');
  if (!tts.some(m => m.id === settings.ttsModel)) {
    const next = tts.find(m => SPEAKS_HEBREW.test(m.id));
    if (next) chooseVoice(next.id);
  }
}

export async function refreshCatalog() {
  try {
    await loadCatalog();
    replaceRetiredModels();
    renderModels();
  } catch { /* offline: the saved choices keep working */ }
}

function chooseVoice(model, voice) {
  const voices = findTtsModel(model)?.voices || [];
  setSetting('ttsModel', model);
  setSetting('ttsVoice', voice ?? PREFERRED_VOICES.find(v => voices.includes(v)) ?? voices[0] ?? '');
}

function keyStatus(text, kind = '') {
  $('keyStatus').textContent = text;
  $('keyStatus').className = `status ${kind}`;
}

const money = value => `$${Number(value).toFixed(2)}`;
const MIN_AUDIO_BALANCE = 0.5;

function balanceText({ balance, limit_remaining: cap }) {
  if (balance == null) {
    return t('OpenRouter doesn’t show this key your balance. See it at openrouter.ai/settings/credits.')
      + (cap == null ? '' : ` ${t('This key may spend up to {sum}, if your account has that much.', { sum: money(cap) })}`);
  }
  const parts = [t('Balance: {sum}.', { sum: money(balance) })];
  if (balance < MIN_AUDIO_BALANCE) parts.push(t('Checking recordings needs at least {sum}.', { sum: money(MIN_AUDIO_BALANCE) }));
  if (cap != null && cap < balance) parts.push(t('This key may spend {sum} of it.', { sum: money(cap) }));
  return parts.join(' ');
}

const savedKeyText = () => t('Saved in this browser: key ending in {end}.', { end: getKey().slice(-4) });

async function showKeyInfo() {
  if (!hasKey()) {
    keyStatus(t('No key yet'));
    return;
  }
  try {
    keyStatus(`${savedKeyText()} ${balanceText(await keyInfo())}`);
  } catch (e) { keyStatus(`${savedKeyText()} ${e.message}`, 'bad'); }
}

async function runKeyTest() {
  setKey($('key').value);
  $('testKey').disabled = true;
  keyStatus(t('Testing…'));
  try {
    keyStatus(`${t('Key works.')} ${savedKeyText()} ${balanceText(await testKey(settings.dealModel))}`, 'ok');
  } catch (e) { keyStatus(e.message, 'bad'); }
  $('testKey').disabled = false;
}

function compareVoices() {
  const known = getCatalog()?.tts;
  const rows = VOICES_TO_COMPARE
    .filter(([model]) => !known || known.some(m => m.id === model))
    .flatMap(([model, voices]) => voices.map(voice => ({ model, voice, name: findTtsModel(model)?.name || model })));
  const dialog = openDialog(`<h2>Compare voices</h2><p>The same sentence in each voice. Pick the one that sounds most Israeli to you.</p>
    <p class="he" lang="he">${SAMPLE}</p><p class="note">Each new voice is a small paid request. Voices you’ve already heard replay for free.</p>
    <div class="list">${rows.map((r, i) => `<div class="item"><button class="round" data-hear="${i}" aria-label="${esc(r.name)}, ${esc(r.voice)}">▶</button><div class="body"><div>${esc(r.voice)}</div><div class="why" data-note="${i}">${esc(r.name)}</div></div><button class="btn ghost" data-use="${i}">${r.model === settings.ttsModel && r.voice === settings.ttsVoice ? t('In use') : t('Use')}</button></div>`).join('')}</div>
    <div class="row"><button class="btn" data-close>Close</button></div>`);
  dialog.onclose = stopSpeaking;
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.querySelector('.list').onclick = async e => {
    const { hear, use } = e.target.closest('button')?.dataset || {};
    if (use) {
      const { model, voice } = rows[use];
      chooseVoice(model, voice);
      renderModels();
      dialog.querySelectorAll('[data-use]').forEach(b => { b.textContent = t(b.dataset.use === use ? 'In use' : 'Use'); });
    }
    if (hear) {
      const { model, voice, name } = rows[hear];
      const note = dialog.querySelector(`[data-note="${hear}"]`);
      note.textContent = t('Loading…');
      try {
        await sayWith(model, voice, SAMPLE);
        note.textContent = name;
      } catch (err) { note.textContent = err.friendly ? err.message : t('Couldn’t play this one.'); }
    }
  };
}

const backupName = () => `shotef-backup-${dayKey()}.json`;
const backupText = () => JSON.stringify(exportData(), null, 1);

function download() {
  const url = URL.createObjectURL(new Blob([backupText()], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: backupName() });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Chrome on Android refuses to share .json files but accepts the same content as .txt.
function shareableBackup() {
  const files = [
    new File([backupText()], backupName(), { type: 'application/json' }),
    new File([backupText()], `${backupName()}.txt`, { type: 'text/plain' }),
  ];
  return files.find(file => navigator.canShare?.({ files: [file] }));
}

const contents = ({ words, phrases, mine, profile }) => t('saved words: {words}, lifelines: {phrases}, words in your list: {mine}, talking time: {time}', {
  words: words.length, phrases: phrases.length, mine: mine.length, time: duration(totals(profile).secs),
});

async function stopKeepingText() {
  if (!hasTexts()) return setSetting('keepText', false);
  const answer = await choose(t('Delete saved texts too?'), t('New rounds won’t save what you said. What about the texts already in History? Corrections stay either way.'), [[t('Delete the texts'), 'delete'], [t('Keep them'), 'keep']]);
  if (answer) setSetting('keepText', false);
  if (answer === 'delete') await deleteTexts().catch(e => toast(e.message));
  renderSettings();
}

async function importFile(file, onImported) {
  try {
    const backup = parseBackup(await file.text());
    const summary = t('This backup has {what}. Merge keeps what’s already here. Replace deletes it first.', { what: `${contents(backup)}, ${t('rounds in history: {n}', { n: backup.history.length })}` });
    const mode = await choose(t('Import backup'), summary, [[t('Merge'), 'merge'], [t('Replace'), 'replace']]);
    if (!mode) return;
    await importData(backup, mode);
    onImported();
    renderSettings();
    toast(t('Backup imported'));
  } catch (e) { toast(e.message); }
}

async function wipe() {
  const sure = await choose(t('Delete everything?'), t('This removes everything from this browser, including your settings and your key ({what}). It can’t be undone.', { what: `${contents(db)}, ${t('rounds in history: {n}', { n: db.history.length })}` }), [[t('Delete it all'), 'yes']]);
  if (!sure) return;
  await clearClips();
  await deleteEverything();
  location.reload();
}

export function renderSettings() {
  $('key').value = getKey();
  document.querySelectorAll('input[data-setting]').forEach(input => { input.checked = settings[input.dataset.setting]; });
  $('shareBtn').hidden = !matchMedia('(pointer: coarse)').matches || !shareableBackup();
  renderModels();
  renderFlags();
  renderDebug();
}

export function openSettings() {
  renderSettings();
  showKeyInfo();
  refreshCatalog();
}

export function initSettings(onImported) {
  $('key').oninput = () => setKey($('key').value);
  $('key').onchange = showKeyInfo;
  $('showKey').onclick = () => {
    const show = $('key').classList.contains('secret');
    $('key').classList.toggle('secret', !show);
    $('showKey').textContent = t(show ? 'Hide' : 'Show');
    $('showKey').setAttribute('aria-pressed', show);
  };
  $('testKey').onclick = runKeyTest;
  $('tab-settings').addEventListener('change', e => {
    const name = e.target.dataset.setting;
    if (!name) return;
    if (name === 'keepText' && !e.target.checked) {
      stopKeepingText();
      return;
    }
    if (name === 'ttsModel') chooseVoice(e.target.value);
    else setSetting(name, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
    renderModels();
  });
  $('voiceSelect').onchange = $('voiceText').onchange = e => setSetting('ttsVoice', e.target.value.trim());
  $('compareBtn').onclick = compareVoices;
  $('exportBtn').onclick = download;
  $('shareBtn').onclick = () => navigator.share({ files: [shareableBackup()] }).catch(e => { if (e.name !== 'AbortError') toast(t('Sharing didn’t work. Use Export.')); });
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = e => {
    const [file] = e.target.files;
    e.target.value = '';
    if (file) importFile(file, onImported);
  };
  $('wipeBtn').onclick = wipe;
}
