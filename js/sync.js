import { getKey, setKey, hasKey } from './api.js';
import { db, importData, parseBackup } from './store.js';
import { totals } from './srs.js';
import { qrSvg } from './qr.js';
import { pack, packKey, unpack, encode, decode, isLocked, newCode, toLink, fromLink } from './synccode.js';
import { t } from './i18n.js';
import { $, esc, duration, openDialog, toast } from './ui.js';

// Phone cameras struggle with denser codes than this.
const MAX_QR_LENGTH = 1500;
const ONBOARDED = 'shotef.onboarded';

const page = () => location.origin + location.pathname;
const keyEnd = key => key.slice(-4);
const isIosBrowser = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone;

let onSynced = () => {};

function screen(html) {
  const dialog = openDialog(html);
  dialog.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => dialog.close(); });
  return dialog;
}

const closeRow = `<div class="row"><button class="btn ghost" data-close>${t('Close')}</button></div>`;

const copyLink = link => navigator.clipboard.writeText(link).then(() => toast(t('Link copied')), () => toast(t('Couldn’t copy. Try again.')));

export function openSend() {
  const code = newCode();
  const dialog = screen(`<h2>${t('Send to another device')}</h2>
    <div class="qr" role="img" aria-label="${t('QR code')}"></div>
    <p id="qrHelp"></p>
    ${hasKey() ? `<label class="check"><input type="checkbox" id="withKey" checked><span>${t('Include my OpenRouter key')}<small>${t('Anyone who photographs this code could spend your credit. Show it only to your own device.')}</small></span></label>` : ''}
    <h3>${t('Or use a link')}</h3>
    <p class="note">${t('Easiest for a computer. Send it to yourself and open it there.')}</p>
    <div class="row start"><button class="btn" id="copyLink" disabled>${t('Copy link')}</button></div>
    <p id="codeNote" hidden>${t('The link is locked, because it holds your key. Type this code on the other device, and don’t send it along with the link:')} <b class="code">${code}</b></p>
    ${closeRow}`);
  const withKey = dialog.querySelector('#withKey'), copy = dialog.querySelector('#copyLink');
  let link = '', latest = 0;

  const prepare = async () => {
    const mine = ++latest, sendKey = !!withKey?.checked;
    copy.disabled = true;
    dialog.querySelector('#codeNote').hidden = !sendKey;
    const text = pack(db, sendKey ? getKey() : '');
    const open = toLink(await encode(text), page());
    if (mine !== latest || !copy.isConnected) return;
    const fits = open.length <= MAX_QR_LENGTH;
    dialog.querySelector('.qr').hidden = !fits;
    dialog.querySelector('.qr').innerHTML = fits ? qrSvg(open) : '';
    dialog.querySelector('#qrHelp').textContent = fits
      ? t('Point your phone’s camera at it and open the link.')
      : t('You have too many words for one QR code. Use the link below.');
    const ready = toLink(await encode(text, sendKey ? code : ''), page());
    if (mine !== latest) return;
    link = ready;
    copy.disabled = false;
  };
  const failed = () => toast(t('Couldn’t make the code. Try again.'));
  copy.onclick = () => copyLink(link);
  if (withKey) withKey.onchange = () => prepare().catch(failed);
  prepare().catch(failed);
}

export function openReceive() {
  const dialog = screen(`<h2>${t('Get from another device')}</h2>
    <p>${t('On the other device, go to Settings → Send to another device.')}</p>
    <p>${t('Scan its QR code with your phone’s camera, or copy its link and paste it here.')}</p>
    <input type="text" id="syncLink" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://…" aria-label="${t('Sync link')}">
    <p class="status bad" id="linkStatus" role="status"></p>
    ${closeRow}`);
  dialog.querySelector('#syncLink').oninput = e => {
    const text = e.target.value.trim(), data = fromLink(text);
    if (data) open(data);
    else dialog.querySelector('#linkStatus').textContent = text && t('That isn’t a sync link.');
  };
}

function open(data) {
  let locked;
  try { locked = isLocked(data); } catch { /* reported below */ }
  if (locked) askCode(data);
  else read(data).catch(broken);
}

const broken = () => screen(`<h2>${t('That code didn’t work')}</h2><p>${t('It may be cut off or from a newer version. Make a new one and try again.')}</p>${closeRow}`);

function askCode(data) {
  const dialog = screen(`<h2>${t('Type the code')}</h2>
    <p>${t('It’s on the other device, under the link.')}</p>
    <input type="text" class="code" id="syncCode" maxlength="12" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" placeholder="XXXX-XXXX" aria-label="${t('Code')}">
    <p class="status bad" id="codeStatus" role="status"></p>
    <div class="row"><button class="btn" id="unlock">${t('Unlock')}</button><button class="btn ghost" data-close>${t('Cancel')}</button></div>`);
  const field = dialog.querySelector('#syncCode'), button = dialog.querySelector('#unlock');
  const unlock = async () => {
    button.disabled = true;
    try {
      await read(data, field.value);
    } catch {
      if (!button.isConnected) return;
      dialog.querySelector('#codeStatus').textContent = t('That code doesn’t fit this link.');
      button.disabled = false;
    }
  };
  button.onclick = unlock;
  field.onkeydown = e => { if (e.key === 'Enter' && !button.disabled) unlock(); };
  field.focus();
}

async function read(data, code) {
  const { backup, key, keyOnly } = unpack(await decode(data, code));
  if (keyOnly) {
    if (!key) throw new Error('Empty link');
    acceptInvite(key);
    return;
  }
  confirmSync(parseBackup(backup), key, data);
}

function keyChoice(key) {
  if (!key || key === getKey()) return '';
  const note = hasKey()
    ? t('This device has a different key, ending in {mine}. The new one ends in {theirs}.', { mine: esc(keyEnd(getKey())), theirs: esc(keyEnd(key)) })
    : t('It ends in {theirs} and will be saved in this browser.', { theirs: esc(keyEnd(key)) });
  return `<label class="check"><input type="checkbox" id="useKey"${hasKey() ? '' : ' checked'}><span>${t('Use the OpenRouter key from the other device')}<small>${note}</small></span></label>`;
}

function confirmSync(backup, key, data) {
  const what = t('saved words: {words}, lifelines: {phrases}, words in your list: {mine}, talking time: {time}', {
    words: backup.words.length, phrases: backup.phrases.length, mine: backup.mine.length, time: duration(totals(backup.profile).secs),
  });
  const dialog = screen(`<h2>${t('Add this to this device?')}</h2>
    <p>${t('From the other device: {what}.', { what })}</p>
    <p class="note">${t('Nothing here is deleted, and nothing is counted twice. Only continue if this came from your own device.')}</p>
    ${isIosBrowser() ? `<p class="note">${t('Did you install the app on this iPhone? It keeps separate data. Copy the link, then paste it in the app under Settings → Get from another device.')} <button class="link" id="forApp">${t('Copy link')}</button></p>` : ''}
    ${keyChoice(key)}
    <div class="row"><button class="btn" id="addAll">${t('Add')}</button><button class="btn ghost" data-close>${t('Cancel')}</button></div>`);
  const forApp = dialog.querySelector('#forApp');
  if (forApp) forApp.onclick = () => copyLink(toLink(data, page()));
  dialog.querySelector('#addAll').onclick = async e => {
    e.target.disabled = true;
    const useKey = !!dialog.querySelector('#useKey')?.checked;
    try {
      await importData(backup, 'merge');
    } catch (error) {
      toast(error.message);
      e.target.disabled = false;
      return;
    }
    if (useKey) setKey(key);
    if (hasKey()) localStorage.setItem(ONBOARDED, '1');
    onSynced();
    offerReturn();
  };
}

function acceptInvite(key) {
  const other = hasKey() && key !== getKey()
    ? `<p class="note">${t('This device has a different key, ending in {mine}. The new one ends in {theirs}.', { mine: esc(keyEnd(getKey())), theirs: esc(keyEnd(key)) })}</p>` : '';
  const dialog = screen(`<h2>${t('You’re invited')}</h2>
    <p>${t('This link comes with an OpenRouter key, so you can practice right away. What you analyze is paid for by the person who sent it, and they may see how much you use it.')}</p>
    ${other}
    <p class="note">${t('Only accept it from someone you know.')}</p>
    <div class="row"><button class="btn" id="acceptKey">${t('Use this key')}</button><button class="btn ghost" data-close>${t('Cancel')}</button></div>`);
  dialog.querySelector('#acceptKey').onclick = () => {
    setKey(key);
    onSynced();
    dialog.close();
    toast(t('Key saved'));
  };
}

function openInvite() {
  const dialog = screen(`<h2>${t('Share the app with a key')}</h2>
    <p>${t('Whoever opens the link can practice on your credit. None of your words or progress are in it.')}</p>
    <label class="field">${t('Key to share')}<input type="text" class="secret" id="inviteKey" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore></label>
    <p class="note">${t('The link isn’t locked, and anyone who has it can read the key and use it anywhere. Make a separate key with a low limit for this, so you can delete it without losing your own.')} <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener">openrouter.ai</a></p>
    <div class="qr" role="img" aria-label="${t('QR code')}" hidden></div>
    <div class="row"><button class="btn" id="copyInvite">${t('Copy link')}</button><button class="btn ghost" data-close>${t('Close')}</button></div>`);
  const field = dialog.querySelector('#inviteKey'), copy = dialog.querySelector('#copyInvite'), qr = dialog.querySelector('.qr');
  let link = '';
  const prepare = async () => {
    const key = field.value.trim(), ready = key ? toLink(await encode(packKey(key)), page()) : '';
    if (key !== field.value.trim()) return;
    link = ready;
    copy.disabled = !link;
    qr.hidden = !link;
    qr.innerHTML = link ? qrSvg(link) : '';
  };
  field.value = getKey();
  field.oninput = prepare;
  copy.onclick = () => copyLink(link);
  prepare();
}

function offerReturn() {
  const dialog = screen(`<h2>${t('This device is up to date')}</h2>
    <p>${t('Talking time in total: {time}.', { time: duration(totals(db.profile).secs) })}</p>
    <p>${t('To update the other device too, send everything back to it.')}</p>
    <div class="row"><button class="btn" id="sendBack">${t('Send back')}</button><button class="btn ghost" data-close>${t('Done')}</button></div>`);
  dialog.querySelector('#sendBack').onclick = openSend;
}

// Takes the data out of the address right away, so the key doesn't stay in the address bar or the history.
function takeFromAddress() {
  const data = fromLink(location.hash);
  if (!data) return false;
  history.replaceState(null, '', location.pathname + location.search);
  open(data);
  return true;
}

export function initSync(synced) {
  onSynced = synced;
  $('sendBtn').onclick = openSend;
  $('receiveBtn').onclick = openReceive;
  $('inviteBtn').onclick = openInvite;
  addEventListener('hashchange', takeFromAddress);
  return takeFromAddress();
}
