import { db, load } from './store.js';
import { level, streak } from './srs.js';
import { initPlay, renderLifelines } from './play.js';
import { initViews, renderWords, renderHistory } from './views.js';
import { initMyList, renderMyList } from './mylist.js';
import { initSettings, openSettings, refreshCatalog } from './settings.js';
import { initDebug } from './debug.js';
import { maybeOnboard, showAbout } from './onboarding.js';
import { $, duration, initSharedButtons } from './ui.js';

const VERSION = '0.1.0';
const ON_OPEN = { words: () => { renderWords(); renderMyList(); }, history: renderHistory, settings: openSettings };

function renderProgress() {
  const { secs, days } = db.profile;
  const now = level(secs);
  $('streak').textContent = streak(days);
  $('talk').textContent = duration(secs);
  $('levelName').textContent = now.name;
  $('levelBar').style.width = `${now.progress * 100}%`;
  $('levelBar').parentElement.title = now.next ? `${duration(now.secsLeft)} more to reach ${now.next}` : '';
}

function openTab(name) {
  for (const button of $('nav').children) {
    const active = button.dataset.tab === name;
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    $(`tab-${button.dataset.tab}`).hidden = !active;
  }
  ON_OPEN[name]?.();
  scrollTo({ top: 0 });
}

function renderAll() {
  renderProgress();
  renderLifelines();
}

await load();
initSharedButtons(renderLifelines);
initViews(() => { renderLifelines(); renderMyList(); });
initMyList();
initPlay(renderProgress);
initSettings(renderAll);
initDebug(VERSION);
renderProgress();
$('nav').onclick = e => {
  const name = e.target.closest('[data-tab]')?.dataset.tab;
  if (name) openTab(name);
};
$('aboutBtn').onclick = showAbout;
maybeOnboard();
refreshCatalog();
navigator.serviceWorker?.register('sw.js').catch(() => {});
