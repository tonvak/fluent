import { getKey, setKey, testKey } from './api.js';
import { Recorder, toWav, micHelp, micSupported } from './audio.js';
import { settings } from './store.js';
import { playUrl, unlockAudio } from './tts.js';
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
  const dialog = openDialog(`<div class="steps">Step ${number} of 3</div><h2>${title}</h2>${body}<div class="row"><button class="btn" id="next">Next</button></div>`, { dismissable: false });
  dialog.querySelector('#next').onclick = next;
  return dialog;
}

function ideaStep() {
  const tip = isIos() && !isInstalled()
    ? '<p class="note">Want it on your home screen? Do that first (Share → Add to Home Screen) and set it up there. The installed app keeps its own separate data.</p>' : '';
  step(1, 'Talk your way to fluent', IDEA + tip, keyStep);
}

function keyStep() {
  let tested = getKey();
  const dialog = step(2, 'Your OpenRouter key', `
    <p>The app uses your own key to check your Hebrew and read words aloud. It’s stored only in this browser.</p>
    <p><input type="password" id="obKey" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-or-…" aria-label="OpenRouter key"></p>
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
    status.textContent = 'Testing the key…';
    tested = value;
    try {
      await testKey(settings.dealModel);
      micStep();
    } catch (e) {
      status.className = 'status bad';
      status.textContent = `${e.message} Press Next again to continue anyway.`;
      button.disabled = false;
    }
  });
  const field = dialog.querySelector('#obKey');
  field.value = getKey();
  field.oninput = () => setKey(field.value);
}

function micStep() {
  const dialog = step(3, 'Can it hear you?', `
    <p>Record three seconds and listen back. Your browser will ask for the microphone.</p>
    <p><button class="btn ghost" id="obMic">Record 3 seconds</button></p>
    <p class="status" id="obStatus" role="status"></p>`, () => {
    localStorage.setItem(DONE_KEY, '1');
    navigator.storage?.persist?.().catch(() => {});
    dialog.close();
  });
  dialog.querySelector('#next').textContent = 'Start playing';
  const button = dialog.querySelector('#obMic'), status = dialog.querySelector('#obStatus');
  button.onclick = async () => {
    const say = (text, kind = '') => { status.textContent = text; status.className = `status ${kind}`; };
    if (!micSupported()) {
      say(window.isSecureContext ? 'This browser can’t record audio. You can type instead.' : micHelp(), 'bad');
      return;
    }
    unlockAudio();
    button.disabled = true;
    const recorder = new Recorder();
    try {
      await recorder.start();
      say('Recording… say something in Hebrew.');
      await new Promise(resolve => setTimeout(resolve, TEST_MS));
      const { blob } = await toWav(await recorder.stop());
      if (recorder.heardNothing) say('That was silent. Check that the mic isn’t muted or covered, then try again.', 'bad');
      else {
        say('Playing it back. If you hear yourself, you’re ready.', 'ok');
        await playUrl(URL.createObjectURL(blob));
      }
    } catch (e) { say(micHelp(e), 'bad'); }
    button.disabled = false;
    button.textContent = 'Try again';
  };
}

export function maybeOnboard() {
  if (localStorage.getItem(DONE_KEY) !== '1') ideaStep();
}
