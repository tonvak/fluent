import { $, esc, toast } from './ui.js';

let last = null;
const isDebug = () => localStorage.getItem('shotef.debug') === '1';
export const newDebug = info => last = { at: new Date().toISOString(), ...info, calls: [] };

const pretty = value => JSON.stringify(value, null, 2);
const sum = (items, pick) => items.reduce((total, item) => total + (pick(item) || 0), 0);

function callBlock({ prompt, raw, ...meta }, i) {
  return `<details class="fold"><summary>Call ${i + 1}: ${esc(meta.model)} (${meta.ms} ms)</summary>
    <pre>${esc(pretty(meta))}</pre><pre dir="auto">${esc(prompt)}</pre><pre dir="auto">${esc(raw || 'no answer')}</pre></details>`;
}

export function renderDebug() {
  $('debug').hidden = !isDebug();
  if (!isDebug()) return;
  $('copyDebug').disabled = !last;
  if (!last) {
    $('debugBody').innerHTML = '<p class="note">Play a round to fill this in.</p>';
    return;
  }
  const { calls, ...info } = last;
  $('debugBody').innerHTML = `<p class="note">${calls.length} calls · ${sum(calls, c => c.ms)} ms · $${sum(calls, c => c.usage?.cost).toFixed(5)}</p>
    <pre>${esc(pretty(info))}</pre>${calls.map(callBlock).join('')}`;
}

export function initDebug(version) {
  let taps = 0, timer;
  $('version').textContent = `Shotef ${version}`;
  $('version').onclick = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { taps = 0; }, 2500);
    if (++taps < 5) return;
    taps = 0;
    localStorage.setItem('shotef.debug', isDebug() ? '0' : '1');
    toast(isDebug() ? 'Debug on' : 'Debug off');
    renderDebug();
  };
  $('copyDebug').onclick = () => navigator.clipboard.writeText(pretty(last)).then(() => toast('Copied'), () => toast('Couldn’t copy'));
}
