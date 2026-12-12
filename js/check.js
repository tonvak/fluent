import { chatJson } from './api.js';
import { listenPrompt, checkPrompt, verifyPrompt } from './prompts.js';
import { strip, normalize } from './text.js';

const MIN_CONFIDENCE = 0.7;
const MAX_FIXES = 4;
const MAX_EXTRAS = 3;
const MAX_SLIPS = 8;

export function rejectReason(fix, transcript) {
  if (!fix || !normalize(fix.said) || !normalize(fix.better)) return 'missing text';
  if (!(Number(fix.confidence) >= MIN_CONFIDENCE)) return `confidence below ${MIN_CONFIDENCE}`;
  if (!normalize(transcript).includes(normalize(fix.said))) return 'not in the transcript';
  if (normalize(fix.said) === normalize(fix.better)) return 'same as the original';
  return null;
}

const cleanFix = fix => ({
  said: strip(fix.said),
  better: strip(fix.better),
  en: strip(fix.en),
  why: strip(fix.why),
  type: strip(fix.type) || 'other',
  word: strip(fix.word) || strip(fix.better),
  confidence: Number(fix.confidence),
});

export function filterFixes(fixes, transcript) {
  const kept = [], dropped = [];
  for (const fix of Array.isArray(fixes) ? fixes : []) {
    const reason = rejectReason(fix, transcript);
    if (reason) dropped.push({ ...fix, reason });
    else kept.push(cleanFix(fix));
  }
  return { kept: kept.slice(0, MAX_FIXES), dropped };
}

export function applyVerdicts(fixes, results) {
  const kept = [], dropped = [];
  fixes.forEach((fix, id) => {
    const verdict = (results || []).find(r => Number(r?.id) === id);
    if (/^keep$/i.test(String(verdict?.verdict).trim())) kept.push(fix);
    else dropped.push({ ...fix, reason: strip(verdict?.reason) || 'no verdict' });
  });
  return { kept, dropped };
}

const records = list => (Array.isArray(list) ? list : []).filter(item => item && typeof item === 'object');

export const cleanAnswers = answers => records(answers)
  .map(a => ({ asked: strip(a.asked), he: strip(a.he), en: strip(a.en), example: strip(a.example), note: strip(a.note) }))
  .filter(a => a.he && (a.en || a.note))
  .slice(0, MAX_EXTRAS);

export function cleanUpgrades(upgrades, transcript, fixes) {
  const fixed = fixes.map(f => normalize(f.said));
  return records(upgrades)
    .map(u => ({ said: strip(u.said), better: strip(u.better), en: strip(u.en), why: strip(u.why) }))
    .filter(u => !rejectReason({ ...u, confidence: 1 }, transcript) && !fixed.includes(normalize(u.said)))
    .slice(0, MAX_EXTRAS);
}

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Models tend to write the corrected form even when they heard the mistake.
// Where that happened, put back what was really said.
export function restoreSlips(transcript, slips) {
  const kept = [];
  for (const { heard, correct } of records(slips).map(s => ({ heard: strip(s.heard), correct: strip(s.correct) }))) {
    if (!normalize(heard) || !normalize(correct) || normalize(heard) === normalize(correct)) continue;
    if (!` ${normalize(transcript)} `.includes(` ${normalize(heard)} `)) {
      const spot = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(correct)}(?![\\p{L}\\p{N}])`, 'u');
      if (!spot.test(transcript)) continue;
      transcript = transcript.replace(spot, () => heard);
    }
    kept.push({ heard, correct });
  }
  return { transcript, slips: kept.slice(0, MAX_SLIPS) };
}

async function listen({ secs, audio, settings, debug }) {
  const heard = await chatJson({
    model: settings.checkModel,
    prompt: listenPrompt(),
    audio,
    maxTokens: checkTokens(secs),
    timeout: 90000 + secs * 300,
    valid: r => typeof r.transcript === 'string',
    log: debug.calls,
  });
  const restored = restoreSlips(strip(heard.transcript), heard.slips);
  Object.assign(debug, { transcriptRaw: heard.transcript, slipsRaw: heard.slips, slipsKept: restored.slips });
  return { ...restored, fluency: heard.fluency };
}

// OpenRouter reserves credit for max_tokens up front, so a needlessly high cap
// turns into a 402 on a nearly empty account. Scale it with the length of the round.
const checkTokens = secs => Math.round(5500 + secs * 20);

export async function checkRound({ card, secs, lifeline, audio, typed, edited, settings, debug }) {
  const text = edited || typed;
  const { transcript, slips, fluency } = text ? { transcript: strip(text) } : await listen({ secs, audio, settings, debug });
  if (!transcript) return { transcript };

  const raw = await chatJson({
    model: settings.checkModel,
    prompt: checkPrompt({ card, secs, lifeline, transcript, slips, typed: !!typed }),
    maxTokens: checkTokens(secs),
    timeout: 90000 + secs * 300,
    valid: r => [r.fixes, r.answers, r.upgrades].some(Array.isArray),
    log: debug.calls,
  });

  const first = filterFixes(raw.fixes, transcript);
  Object.assign(debug, { fixesRaw: raw.fixes, droppedByFilter: first.dropped, fixesFiltered: first.kept });

  let fixes = first.kept, verified = settings.verify ? 'nothing to verify' : 'off';
  if (settings.verify && fixes.length) {
    try {
      const answer = await chatJson({
        model: settings.verifyModel || settings.checkModel,
        prompt: verifyPrompt({ transcript, fixes }),
        maxTokens: 4000,
        timeout: 60000,
        valid: r => Array.isArray(r.results),
        log: debug.calls,
      });
      const second = applyVerdicts(fixes, answer.results);
      debug.droppedByVerify = second.dropped;
      fixes = second.kept;
      verified = 'yes';
    } catch {
      verified = 'failed';
    }
  }
  Object.assign(debug, { verified, fixesShown: fixes, answersRaw: raw.answers, upgradesRaw: raw.upgrades });

  const offered = [...card.helpers, ...card.review].map(w => w.he);
  const used = (Array.isArray(raw.used) ? raw.used : []).map(strip);
  return {
    transcript,
    answers: cleanAnswers(raw.answers),
    fixes,
    upgrades: cleanUpgrades(raw.upgrades, transcript, fixes),
    verified,
    phrase: strip(raw.phrase?.he) ? { he: strip(raw.phrase.he), en: strip(raw.phrase.en) } : null,
    used: offered.filter(he => used.includes(he)),
    lifelineUsed: !!lifeline && raw.lifeline_used === true,
    fluency: Math.max(1, Math.min(5, Math.round(Number(fluency ?? raw.fluency)) || 3)),
    praise: strip(raw.praise),
    tip: strip(raw.tip),
  };
}
