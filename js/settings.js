import { getKey, setKey, hasKey, keyInfo, testKey, loadCatalog, getCatalog, findTtsModel } from './api.js';
import { db, settings, setSetting, exportData, parseBackup, importData, deleteEverything } from './store.js';
import { dayKey, totals } from './srs.js';
import { sayWith, clearClips, stopSpeaking } from './tts.js';
import { renderFlags } from './views.js';
import { renderDebug } from './debug.js';
import { $, esc, toast, openDialog, choose } from './ui.js';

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
    + `<optgroup label="Suggested">${options(suggested, current)}</optgroup><optgroup label="All">${options(rest, current)}</optgroup>`;
  if (!current) select.value = '';
}

const field = name => document.querySelector(`[data-setting="${name}"]`);

function renderModels() {
  const { chat = [], tts = [] } = getCatalog() || {};
  fillModels(field('dealModel'), chat, isGeminiFlash);
  fillModels(field('checkModel'), chat.filter(m => m.audio), isGeminiFlash);
  fillModels(field('verifyModel'), chat, id => isGeminiFlash(id) || isClaude(id), '<option value="">Same as listening model</option>');
  fillModels(field('ttsModel'), tts, id => SPEAKS_HEBREW.test(id));
  field('ttsModel').querySelector('optgroup').label = 'Speaks Hebrew';
  field('ttsModel').querySelector('optgroup:last-child').label = 'Hebrew not confirmed';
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
    return `OpenRouter doesn’t show this key your balance. See it at openrouter.ai/settings/credits.${cap == null ? '' : ` This key may spend up to ${money(cap)}, if your account has that much.`}`;
  }
  const parts = [`Balance: ${money(balance)}.`];
  if (balance < MIN_AUDIO_BALANCE) parts.push(`Checking recordings needs at least ${money(MIN_AUDIO_BALANCE)}.`);
  if (cap != null && cap < balance) parts.push(`This key may spend ${money(cap)} of it.`);
  return parts.join(' ');
}

const savedKeyText = () => `Saved in this browser: key ending in ${getKey().slice(-4)}.`;

async function showKeyInfo() {
  if (!hasKey()) {
    keyStatus('No key yet');
    return;
  }
  try {
    keyStatus(`${savedKeyText()} ${balanceText(await keyInfo())}`);
  } catch (e) { keyStatus(`${savedKeyText()} ${e.message}`, 'bad'); }
}

async function runKeyTest() {
  setKey($('key').value);
  $('testKey').disabled = true;
  keyStatus('Testing…');
  try {
    keyStatus(`Key works. ${savedKeyText()} ${balanceText(await testKey(settings.dealModel))}`, 'ok');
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
    <div class="list">${rows.map((r, i) => `<div class="item"><button class="round" data-hear="${i}" aria-label="Play ${esc(r.name)}, ${esc(r.voice)}">▶</button><div class="body"><div>${esc(r.voice)}</div><div class="why" data-note="${i}">${esc(r.name)}</div></div><button class="btn ghost" data-use="${i}">${r.model === settings.ttsModel && r.voice === settings.ttsVoice ? 'In use' : 'Use'}</button></div>`).join('')}</div>
    <div class="row"><button class="btn" data-close>Close</button></div>`);
  dialog.onclose = stopSpeaking;
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.querySelector('.list').onclick = async e => {
    const { hear, use } = e.target.closest('button')?.dataset || {};
    if (use) {
      const { model, voice } = rows[use];
      chooseVoice(model, voice);
      renderModels();
      dialog.querySelectorAll('[data-use]').forEach(b => { b.textContent = b.dataset.use === use ? 'In use' : 'Use'; });
    }
    if (hear) {
      const { model, voice, name } = rows[hear];
      const note = dialog.querySelector(`[data-note="${hear}"]`);
      note.textContent = 'Loading…';
      try {
        await sayWith(model, voice, SAMPLE);
        note.textContent = name;
      } catch (err) { note.textContent = err.friendly ? err.message : 'Couldn’t play this one.'; }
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

async function importFile(file, onImported) {
  try {
    const backup = parseBackup(await file.text());
    const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const summary = `This backup has ${count(backup.words.length, 'saved word')}, ${count(backup.phrases.length, 'lifeline')}, ${count(backup.mine.length, 'list word')} and ${duration(totals(backup.profile).secs)} of talking. Merge keeps what’s already here. Replace deletes it first.`;
    const mode = await choose('Import backup', summary, [['Merge', 'merge'], ['Replace', 'replace']]);
    if (!mode) return;
    await importData(backup, mode);
    onImported();
    renderSettings();
    toast('Backup imported');
  } catch (e) { toast(e.message); }
}

async function wipe() {
  const size = `${db.words.length} saved words, ${db.phrases.length} lifelines, ${db.mine.length} words in your list and ${duration(totals(db.profile).secs)} of talking`;
  const sure = await choose('Delete everything?', `This removes ${size}, your settings and your key from this browser. It can’t be undone.`, [['Delete it all', 'yes']]);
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
    $('showKey').textContent = show ? 'Hide' : 'Show';
    $('showKey').setAttribute('aria-pressed', show);
  };
  $('testKey').onclick = runKeyTest;
  $('tab-settings').addEventListener('change', e => {
    const name = e.target.dataset.setting;
    if (!name) return;
    if (name === 'ttsModel') chooseVoice(e.target.value);
    else setSetting(name, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
    renderModels();
  });
  $('voiceSelect').onchange = $('voiceText').onchange = e => setSetting('ttsVoice', e.target.value.trim());
  $('compareBtn').onclick = compareVoices;
  $('exportBtn').onclick = download;
  $('shareBtn').onclick = () => navigator.share({ files: [shareableBackup()] }).catch(e => { if (e.name !== 'AbortError') toast('Sharing didn’t work. Use Export.'); });
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = e => {
    const [file] = e.target.files;
    e.target.value = '';
    if (file) importFile(file, onImported);
  };
  $('wipeBtn').onclick = wipe;
}
