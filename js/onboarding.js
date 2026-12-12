import { getKey, setKey, keyInfo } from './api.js';
import { Recorder, toWav, micHelp, micSupported } from './audio.js';
import { t, langButton } from './i18n.js';
import { openDialog } from './ui.js';

const DONE_KEY = 'shotef.onboarded';
const TEST_MS = 3000;

const IDEA = `<p><b>You learn to speak by speaking.</b> Understanding Hebrew and producing it are two different skills, and only practice builds the second.</p>
  <p>Get a word, talk until the timer runs out, take the fixes. The words you missed come back until they’re yours.</p>`;

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isInstalled = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;

export function showAbout() {
  const dialog = openDialog(`<h2>Why talking works</h2>${IDEA}<div class="row"><button class="btn">Got it</button></div>`);
  dialog.querySelector('button').onclick = () => dialog.close();
}

function step(number, title, body, next) {
  const dialog = openDialog(`<div class="steps">${t('Step {n} of 3', { n: number })}</div><h2>${title}</h2>${body}<div class="row"><button class="btn" id="next">Next</button></div>`, { dismissable: false });
  dialog.querySelector('#next').onclick = next;
  return dialog;
}

function ideaStep() {
  const tip = isIos() && !isInstalled()
    ? '<p class="note">Want it on your home screen? Do that first (Share → Add to Home Screen) and set it up there. The installed app keeps its own separate data.</p>' : '';
  step(1, 'Talk your way to fluent', IDEA + tip + `<p>${langButton()}</p>`, keyStep);
}

function keyStep() {
  let tested = getKey();
  const dialog = step(2, 'Your OpenRouter key', `
    <p>The app uses your own key to check your Hebrew and read words aloud. It’s stored only in this browser.</p>
    <p><input type="text" class="secret" id="obKey" name="openrouter-obKey" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore placeholder="sk-or-…" aria-label="OpenRouter key"></p>
    <p class="note"><a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener">Create a separate key</a> with a spending limit for this app, and turn off auto top-up. Checking recordings needs a balance of at least $0.50. You can also skip this and add a key later in Settings.</p>
    <p class="status" id="obStatus" role="status"></p>`, async () => {
    const value = dialog.querySelector('#obKey').value.trim();
    if (!value || value === tested) {
      micStep();
      return;
    }
    const button = dialog.querySelector('#next'), status = dialog.querySelector('#obStatus');
    button.disabled = true;
    status.className = 'status';
    status.textContent = t('Testing the key…');
    tested = value;
    try {
      await keyInfo();
      micStep();
    } catch (e) {
      status.className = 'status bad';
      status.textContent = `${e.message} ${t('Press Next again to continue anyway.')}`;
      button.disabled = false;
    }
  });
  const field = dialog.querySelector('#obKey');
  field.value = getKey();
  field.oninput = () => setKey(field.value);
}

function micStep() {
  const dialog = step(3, 'Can it hear you?', `
    <p>Say something for three seconds. Your browser will ask for the microphone. Nothing is kept or sent.</p>
    <p><button class="btn ghost" id="obMic">Test the mic</button></p>
    <p class="status" id="obStatus" role="status"></p>`, () => {
    localStorage.setItem(DONE_KEY, '1');
    navigator.storage?.persist?.().catch(() => {});
    dialog.close();
  });
  dialog.querySelector('#next').textContent = t('Start playing');
  const button = dialog.querySelector('#obMic'), status = dialog.querySelector('#obStatus');
  button.onclick = async () => {
    const say = (text, kind = '') => { status.textContent = text; status.className = `status ${kind}`; };
    if (!micSupported()) {
      say(window.isSecureContext ? t('This browser can’t record audio. You can type instead.') : micHelp(), 'bad');
      return;
    }
    button.disabled = true;
    const recorder = new Recorder();
    try {
      await recorder.start();
      say(t('Listening… say something in Hebrew.'));
      await new Promise(resolve => setTimeout(resolve, TEST_MS));
      await toWav(await recorder.stop());
      if (recorder.heardNothing) say(t('That was silent. Check that the mic isn’t muted or covered, then try again.'), 'bad');
      else say(t('I can hear you. You’re ready.'), 'ok');
    } catch (e) { say(micHelp(e), 'bad'); }
    button.disabled = false;
    button.textContent = t('Try again');
  };
}

export function maybeOnboard() {
  if (localStorage.getItem(DONE_KEY) !== '1') ideaStep();
}
