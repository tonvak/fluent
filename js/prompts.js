const named = ({ he, en }) => en ? `"${he}" (${en})` : `"${he}"`;

export function dealPrompt(card) {
  const missing = [
    !card.en && ['"en"', 'the meaning of the word in English, 1-4 words.'],
    !card.ex && ['"ex"', 'one short, funny or relatable sentence in Hebrew, at most 12 words, that an Israeli would really say with this word.'],
  ].filter(Boolean);
  return `You help run a Hebrew speaking game. The player understands everyday spoken Israeli Hebrew well and is about to talk out loud about one word.
The word is ${named(card)}. Do not replace it or suggest another word. If it is slang or rude, treat it as normal vocabulary and stay natural.

Return helper material for this word:
- "helpers": exactly 2 common, everyday spoken Hebrew words that would be useful when talking about "${card.he}". Not the word itself or another form of it. Each with an English gloss of 1-3 words.
- "spark": one short question in Hebrew, at most 10 words, that invites a story, a memory or an opinion about it. Address the player in a way that works for any gender.
${missing.map(([name, rule]) => `- ${name}: ${rule}\n`).join('')}
Only use words a native Israeli would use in casual conversation. If unsure about a word, choose a more common one. Never use nikud.
Return ONLY JSON: {"helpers":[{"he":"","en":""},{"he":"","en":""}],"spark":""${missing.map(([name]) => `,${name}:""`).join('')}}`;
}

export function checkPrompt({ card, secs, lifeline, typed }) {
  const bonus = [...card.helpers, ...card.review].map(w => w.he).join(', ');
  return `You are a careful Hebrew speaking coach. The speaker understands everyday spoken Israeli Hebrew well, and their goal is fluent everyday speaking. They just ${typed ? 'wrote' : 'talked'} for about ${secs} seconds about the word ${named(card)}. Where they got stuck they may have fallen back to English words.

${typed ? `They typed their answer instead of recording it. This is the transcript:
"""${typed}"""` : 'The recording is attached. First listen to all of it, then answer.'}

Helper and review words they were offered: ${bonus || 'none'}
Lifeline phrase they wanted to try: ${lifeline || 'none'}

Return ONLY one JSON object with these fields:
- "transcript": ${typed ? 'always an empty string, because the text is already known.' : 'a faithful transcript of what was actually said, in Hebrew script without nikud. Keep their mistakes exactly as they said them; do not repair anything. Keep English words they fell back on in English letters. If there is no speech, use an empty string and no fixes.'}
- "fixes": up to 4 fixes, most useful first, and only ones a native speaker would clearly make. Zero fixes is a perfectly good answer.
- "phrase": {"he","en"}: one everyday connector or opener of 2-5 words that works in any story and buys time to think, such as "מה שקרה זה ש" or "בקיצור, מה שאני אומר". Choose one that fits a spot where they hesitated, repeated themselves or switched to English. Not a noun from this story, not a repeat of a fix, not something they already said.
- "used": the helper and review words they really used in any form, written exactly as listed above.
- "lifeline_used": true or false.
- "fluency": 1-5, for flow and ease, not for grammar.
- "praise": at most 10 words in English, specific to what they said.
- "tip": one actionable English sentence, at most 15 words, about structure, storytelling or keeping momentum.

Rules for fixes:
- Never flag a style preference, a valid alternative, slang, or normal spoken grammar. Never rewrite whole sentences.
- ${typed ? 'Ignore punctuation and typing slips.' : 'If a part of the audio is unclear, skip it rather than guess. Do not turn a possible mishearing into a fix.'}
- The speaker can be of any gender. Never correct the gender they use for themselves.
- Each fix is {"said","better","en","why","type","word","confidence"}:
  "said": an EXACT substring of ${typed ? 'the typed text' : 'your transcript'}, 1-5 words.
  "better": what a native would say there, 1-5 words, different from "said".
  "en": short English gloss of "better".
  "why": at most 8 English words, e.g. "חלון is masculine".
  "type": one of gender, conjugation, wrong_word, unnatural, english_fallback, preposition, other.
  "word": the one Hebrew word worth remembering, in dictionary form.
  "confidence": 0 to 1, how sure you are that the original is wrong and that you heard it correctly.

Never use nikud anywhere.`;
}

export const verifyPrompt = ({ transcript, fixes }) => `You are a native Israeli Hebrew speaker checking a language coach's corrections. Coaches often "correct" Hebrew that was fine.

This is the transcript of a learner speaking casually:
"""${transcript}"""

Proposed fixes:
${JSON.stringify(fixes.map(({ said, better, why }, id) => ({ id, said, better, why })), null, 1)}

For each fix, is the original actually wrong in everyday spoken Israeli Hebrew, and is the correction what a native speaker would say? Judge it in the context of the transcript. An English word where Hebrew was expected counts as wrong. Answer "keep" only if both are true, otherwise "drop". If you are not sure, answer "drop".

Return ONLY JSON: {"results":[{"id":0,"verdict":"keep or drop","reason":"at most 12 English words"}]}`;
