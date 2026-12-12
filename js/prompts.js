import { lang, LANGS } from './i18n.js';

// Explanations are in the app's language. Learners also fall back to it when a Hebrew word is missing.
const LANGUAGE = LANGS[lang];
const FALLBACK = lang === 'en' ? 'English' : `English or ${LANGUAGE}`;
const IN_LANGUAGE = lang === 'en' ? '' : `
Everything that is not Hebrew must be in natural, simple ${LANGUAGE}: all meanings, questions, notes, reasons, praise and tips. That includes every field called "en", even though the examples here are in English. Address the player politely in a way that works for any gender, which in Russian means "вы".
`;

const named = ({ he, en }) => en ? `"${he}" (${en})` : `"${he}"`;

export function dealPrompt(card) {
  const missing = [
    !card.en && ['"en"', `the meaning of the word in ${LANGUAGE}, 1-4 words.`],
    !card.ex && ['"ex"', 'one short, funny or relatable sentence in Hebrew, at most 12 words, that an Israeli would really say with this word.'],
  ].filter(Boolean);
  return `You help run a Hebrew speaking game. The player understands everyday spoken Israeli Hebrew well and is about to talk out loud about one word.
The word is ${named(card)}. Do not replace it or suggest another word. If it is slang or rude, treat it as normal vocabulary and stay natural.

Return helper material for this word:
- "helpers": exactly 2 common, everyday spoken Hebrew words that would be useful when talking about "${card.he}". Not the word itself or another form of it. Each with a gloss in ${LANGUAGE} of 1-3 words.
- "spark": one short question in Hebrew, at most 10 words, that invites a story, a memory or an opinion about it. Address the player in a way that works for any gender.
${missing.map(([name, rule]) => `- ${name}: ${rule}\n`).join('')}
Only use words a native Israeli would use in casual conversation. If unsure about a word, choose a more common one. Never use nikud.
${IN_LANGUAGE}Return ONLY JSON: {"helpers":[{"he":"","en":""},{"he":"","en":""}],"spark":""${missing.map(([name]) => `,${name}:""`).join('')}}`;
}

export const listenPrompt = () => `You are a forensic transcriber for a study of how learners speak Hebrew. Their mistakes are the data. A transcript that quietly repairs a mistake ruins the study.

Write down the sounds you hear, not what the speaker meant to say.
- Keep every wrong gender, wrong verb form, wrong preposition, missing word and wrong ending. If they say "אחותי הלך", write "אחותי הלך", never "אחותי הלכה".
- Keep repeated words, restarts and fillers such as "אה" and "כאילו". Write "..." for a pause of two seconds or more.
- If they say a word that doesn't exist, spell it the way it sounds.
- Write English words in English letters and Russian words in Russian letters. Do not translate them.
- Hebrew script, no nikud, normal punctuation.
- If a part is unclear, write what it sounds most like. Never add words that weren't said.

Then listen a second time, only to the word endings, the verb forms and the small words, and compare them with your transcript.

Return ONLY JSON: {"transcript":"","slips":[{"heard":"","correct":""}],"fluency":3}
- "transcript": the transcript. An empty string if there is no speech.
- "slips": every place where you clearly heard something a native speaker would not say. "heard" is 1-5 words exactly as they sounded, "correct" is the standard form. Only what you really heard, never a guess. Use an empty list if there are none.
- "fluency": 1-5, for flow and ease, not for grammar.`;

export function checkPrompt({ card, secs, lifeline, transcript, slips = [], typed }) {
  const bonus = [...card.helpers, ...card.review].map(w => w.he).join(', ');
  return `You are a careful Hebrew speaking coach. The speaker understands everyday spoken Israeli Hebrew well, and their goal is fluent everyday speaking. They just ${typed ? 'wrote' : 'talked'} for about ${secs} seconds about the word ${named(card)}. Where they got stuck they may have fallen back to ${FALLBACK} words.

${typed ? 'This is what they typed:' : 'This is a word-for-word transcript of what they said, with their mistakes left in. "..." marks a long pause:'}
"""${transcript}"""
${slips.length ? `
The transcriber clearly heard these, so look at each one first. Leave out any that is normal spoken Hebrew:
${slips.map(s => `- said "${s.heard}", standard form "${s.correct}"`).join('\n')}
` : ''}
Helper and review words they were offered: ${bonus || 'none'}
Lifeline phrase they wanted to try: ${lifeline || 'none'}

Return ONLY one JSON object with these fields:
- "answers": help with words they were missing, up to 3. Go through the transcript looking for every place where they ask how to say something, doubt a word, describe a word they can't find, or fall back to ${FALLBACK}, and answer each one. Also look for misunderstandings: if they say they don't know what "${card.he}" or another word means, guess its meaning wrong, or use it in a sense it doesn't have, put that first, with "he" as that word, "en" as its real meaning, and "note" as what they seem to have thought and what it really means. A playful or loose use is not a misunderstanding. Empty list only if there is nothing to answer. Each is {"asked","he","en","example","note"}:
  "asked": what they were looking for, at most 8 words in ${LANGUAGE}.
  "he": the word or phrase an Israeli would really use there, 1-4 words, in dictionary form.
  "en": its meaning in ${LANGUAGE}, 1-5 words.
  "example": one short natural Hebrew sentence using it, retelling something from their own story.
  "note": at most 20 words in ${LANGUAGE} answering their question directly. If the form they asked about doesn't exist or nobody says it, say so and explain what people say instead. Never invent a word.
  For example, for someone who says "איך אומרים גחמה כשם פועל": {"asked":"a verb from גחמה","he":"להתחשק","en":"to suddenly feel like","example":"פתאום התחשק לי שוקולד.","note":"גחמה has no common verb. People say התחשק לי for a sudden craving."}
- "fixes": real mistakes, up to 4, most useful first. Check the transcript sentence by sentence for gender, conjugation, prepositions, wrong words and word-for-word translations from ${FALLBACK}. If there are none, use an empty list.
- "upgrades": the 2-3 places where a fluent speaker would put it noticeably better, even though the original is not wrong: a vague or repeated word that has a precise one, a clumsy phrase that has a common idiom. Give them whenever there are at least two full sentences. Each is {"said","better","en","why"}, with "said" and "better" as in the rules for fixes and "why" at most 10 words in ${LANGUAGE} on what it adds. Everyday spoken Hebrew only, nothing literary. Not something already in "fixes" or "answers".
- "phrase": {"he","en"}: one everyday connector or opener of 2-5 words that works in any story and buys time to think, such as "מה שקרה זה ש" or "בקיצור, מה שאני אומר". Choose one that fits a spot where they hesitated, repeated themselves or switched to ${FALLBACK}. Not a noun from this story, not a repeat of a fix, not something they already said.
- "used": the helper and review words they really used in any form, written exactly as listed above.
- "lifeline_used": true or false.
- "fluency": 1-5, for flow and ease, not for grammar.
- "praise": at most 12 words in ${LANGUAGE}, quoting or naming one Hebrew word or phrase they used well.
- "tip": one actionable sentence in ${LANGUAGE}, at most 20 words, that names a moment in this story and what to add or change there. No general advice about pauses, fillers or confidence.

Rules for fixes:
- A fix is only for something a native speaker would call wrong. Style, valid alternatives and normal spoken grammar belong in "upgrades" or nowhere. Never rewrite whole sentences.
- ${typed ? 'Ignore punctuation and typing slips.' : 'Ignore punctuation, spelling, fillers and restarts. Only correct what can be heard when it is said aloud.'}
- The speaker can be of any gender. Never correct the gender they use for themselves.
- Each fix is {"said","better","en","why","type","word","confidence"}:
  "said": an EXACT substring of the text above, 1-5 words.
  "better": what a native would say there, 1-5 words, different from "said".
  "en": short gloss of "better" in ${LANGUAGE}.
  "why": at most 8 words in ${LANGUAGE}, e.g. "חלון is masculine".
  "type": one of gender, conjugation, wrong_word, unnatural, english_fallback, preposition, other.
  "word": the one Hebrew word worth remembering, in dictionary form.
  "confidence": 0 to 1, how sure you are that the original is wrong.
${IN_LANGUAGE}
Never use nikud anywhere.`;
}

export const verifyPrompt = ({ transcript, fixes }) => `You are a native Israeli Hebrew speaker checking a language coach's corrections. Coaches often "correct" Hebrew that was fine.

This is the transcript of a learner speaking casually:
"""${transcript}"""

Proposed fixes:
${JSON.stringify(fixes.map(({ said, better, why }, id) => ({ id, said, better, why })), null, 1)}

For each fix, is the original actually wrong in everyday spoken Israeli Hebrew, and is the correction what a native speaker would say? Judge it in the context of the transcript. A word from another language where Hebrew was expected counts as wrong. Answer "keep" only if both are true, otherwise "drop". If you are not sure, answer "drop".

Return ONLY JSON: {"results":[{"id":0,"verdict":"keep or drop","reason":"at most 12 English words"}]}`;
