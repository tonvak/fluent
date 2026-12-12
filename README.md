# שוטף / Shotef

A timed Hebrew speaking game for people who understand everyday Israeli Hebrew and want to speak it fluently. Get a word, talk until the timer runs out, take the fixes.

**Play it:** https://tonvak.github.io/fluent/

It's a static site with no backend. You bring your own [OpenRouter](https://openrouter.ai) key, and the page calls OpenRouter directly.

## Set up

1. **Get a key.** Create one at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys). Make a separate key for this app, give it a small spending limit, and turn off auto top-up.
2. **Add credit.** OpenRouter refuses recordings when your balance is under $0.50. Typed rounds and the word helper work below that.
3. **Put it on GitHub Pages.** Push this repo to GitHub, then go to Settings → Pages → Deploy from a branch → `main`, `/ (root)`. There is no build step.
4. **Open the Pages URL on your phone.** To install it, use Share → Add to Home Screen (iPhone) or the Install option in the browser menu (Android).

On iPhone, install the app before you set it up. The installed app and Safari keep separate data, so your key and words don't carry over. Export and import moves the words.

## Privacy

When you press Analyze, your recording is sent to OpenRouter and the model provider for checking. Nothing is sent before that, and the app never stores a recording, plays it back or keeps the text. Rounds stop at 10 minutes. Don't say anything private.

The key, saved words and progress stay in your browser. Exports never include the key. There are no analytics; the only third parties are OpenRouter and Google Fonts.

## Run it locally

```
npm start        # http://localhost:8080
npm test
```

No install is needed, only Node 20.11 or newer. The server also runs a fake OpenRouter, so you can try everything without a key or credits. In the browser console:

```js
localStorage['shotef.baseUrl'] = location.origin + '/mock'
```

Then save any text as your key. `bad`, `broke`, `busy` and `garbled` trigger the error cases. Remove the item to go back to the real service.

## How it fits together

| File | Job |
| --- | --- |
| `js/api.js` | Every OpenRouter call. Change `BASE_URL` to move to a backend, and add the new address to the `connect-src` rule in `index.html` |
| `js/audio.js` | Recording, and conversion to 16 kHz mono WAV |
| `js/prompts.js`, `js/check.js` | Prompts, fix filtering, and the second-opinion pass |
| `js/tts.js` | Speech, with an IndexedDB cache |
| `js/deck.js`, `js/mylist.js` | Word lists: built-in, pasted, and the list editor |
| `js/store.js`, `js/srs.js` | Local data, export/import, forgetting curve |
| `js/play.js`, `js/settings.js`, `js/views.js`, `js/onboarding.js` | Screens |
| `sw.js` | Offline app shell. Add new files to its `SHELL` list |

**Debug panel:** tap the version number at the bottom of Settings five times. It shows prompts, raw answers, dropped fixes, timing and cost for the last round.

## The word deck

`data/words.json` has about 300 words and phrases picked to start a story: awkward moments, gossip, slang, bad decisions. Each has an example sentence. Claude wrote them all, and a native speaker hasn't reviewed them yet.

To play with your own words, open **Words → Paste my words** in the app. Put one word per line, optionally followed by a meaning: `פדיחה - embarrassing moment`. Missing meanings and examples are filled in the first time a word is dealt. Progress belongs to the word, so editing the list doesn't reset it.

`lists/rich.txt` is a ready-made list of richer, non-basic words.

To add more words from a real frequency list, which needs OpenRouter credit:

```
OPENROUTER_API_KEY=... node scripts/build-deck.mjs --limit 100   # cheap trial, leaves the deck alone
OPENROUTER_API_KEY=... node scripts/build-deck.mjs --budget 5    # full run, stops at $5
```

In PowerShell, set the key first with `$env:OPENROUTER_API_KEY = '...'`.

To prune the deck by hand, run `npm start` and open `http://localhost:8080/scripts/deck-review.html`.

## Credits

Word frequencies come from [FrequencyWords](https://github.com/hermitdave/FrequencyWords) by Hermit Dave (`content/2018/he`), built from [OpenSubtitles 2018](http://opus.nlpl.eu/OpenSubtitles2018.php). Its content is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), so `data/words.json` is shared under the same license.
