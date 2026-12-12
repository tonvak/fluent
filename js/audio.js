import { t } from './i18n.js';

const RATE = 16000;
const SILENCE_LEVEL = 0.008;
const SILENCE_MS = 5000;

const pickMime = () => ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']
  .find(t => MediaRecorder.isTypeSupported?.(t));

// iOS routes audio quietly through the earpiece after recording unless the session type is reset.
function audioSession(type) {
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* optional API */ }
}

export const micSupported = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export class Recorder {
  #stream; #recorder; #ctx; #chunks = []; #meter; #wakeLock; #stopped;
  peak = 0;

  async start({ onLevel, onSilence, onInterrupted } = {}) {
    audioSession('play-and-record');
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.#ctx = new Ctx();
    this.#ctx.resume().catch(() => {});
    try {
      this.#stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      const mimeType = pickMime();
      this.#recorder = new MediaRecorder(this.#stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 64000 });
      this.#recorder.ondataavailable = e => { if (e.data.size) this.#chunks.push(e.data); };
      this.#stopped = new Promise(resolve => { this.#recorder.onstop = resolve; });
      this.#stream.getAudioTracks()[0].onended = () => onInterrupted?.();
      this.#recorder.start(1000);
    } catch (e) {
      this.#release();
      throw e;
    }
    this.#watchLevel(onLevel, onSilence);
    navigator.wakeLock?.request('screen').then(lock => {
      if (this.#stream) this.#wakeLock = lock;
      else lock.release();
    }).catch(() => {});
  }

  #watchLevel(onLevel, onSilence) {
    const analyser = this.#ctx.createAnalyser();
    analyser.fftSize = 1024;
    this.#ctx.createMediaStreamSource(this.#stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let lastLoud = Date.now(), silent = false;
    this.#meter = setInterval(() => {
      if (this.#ctx.state !== 'running') {
        this.#ctx.resume().catch(() => {});
        return;
      }
      analyser.getFloatTimeDomainData(samples);
      const level = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
      this.peak = Math.max(this.peak, level);
      if (level > SILENCE_LEVEL) lastLoud = Date.now();
      const nowSilent = Date.now() - lastLoud > SILENCE_MS;
      if (nowSilent !== silent) onSilence?.(silent = nowSilent);
      onLevel?.(Math.min(1, level * 6));
    }, 80);
  }

  get heardNothing() { return this.peak < SILENCE_LEVEL; }

  async stop() {
    if (this.#recorder.state !== 'inactive') this.#recorder.stop();
    await this.#stopped;
    const type = this.#recorder.mimeType || this.#chunks[0]?.type || '';
    this.#release();
    return new Blob(this.#chunks, { type });
  }

  #release() {
    clearInterval(this.#meter);
    this.#stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
    this.#stream = null;
    this.#ctx?.close().catch(() => {});
    this.#wakeLock?.release().catch(() => {});
    audioSession('playback');
  }
}

// Decoding in a 16 kHz context resamples on the fly, which keeps a 10-minute round
// from expanding to hundreds of MB of 48 kHz floats on a phone.
async function decode(bytes) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  try {
    return await new Offline(1, 1, RATE).decodeAudioData(bytes.slice(0));
  } catch {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    try { return await ctx.decodeAudioData(bytes); } finally { ctx.close().catch(() => {}); }
  }
}

async function toMono16k(buffer) {
  if (buffer.sampleRate === RATE && buffer.numberOfChannels === 1) return buffer.getChannelData(0);
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Offline(1, Math.ceil(buffer.duration * RATE), RATE);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
  return (await ctx.startRendering()).getChannelData(0);
}

export function encodeWav(samples, rate = RATE) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const ascii = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

export async function toWav(recording) {
  const samples = await toMono16k(await decode(await recording.arrayBuffer()));
  return { blob: encodeWav(samples), seconds: samples.length / RATE, sourceType: recording.type, sourceBytes: recording.size };
}

export const toBase64 = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export function micHelp(error) {
  if (!window.isSecureContext) return t('The mic only works on https pages.');
  if (error?.name === 'NotFoundError') return t('No microphone found on this device.');
  if (error?.name === 'NotReadableError') return t('Another app is using the mic. Close it and try again.');
  if (error?.name !== 'NotAllowedError') return t('The mic didn’t start. Try again, or type instead.');
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) {
    return t('The mic is blocked. In Safari, tap the page menu in the address bar → Website Settings → Microphone → Allow. If you installed the app: Settings → Apps → Safari → Microphone → Allow. Then reload.');
  }
  if (/Android/.test(navigator.userAgent)) {
    return t('The mic is blocked. Tap the icon left of the address → Permissions → Microphone → Allow. If you installed the app: long-press its icon → App info → Permissions. Then reload.');
  }
  return t('The mic is blocked. Click the icon left of the address, allow the microphone, then reload.');
}
