# שוטף · Shotef

**Get a Hebrew word. Talk about it until the timer runs out. See what to fix.**

Shotef is for people who understand everyday Hebrew but freeze when they have to speak it. It runs in the browser, works on phones, and uses your own [OpenRouter](https://openrouter.ai) key. The app and the explanations are in English or Russian.

### [▶ Open the app](https://tonvak.github.io/fluent/)

| Get a word | See what to fix |
| :---: | :---: |
| <img src="docs/word.jpg" width="280" alt="A card with the word פדיחה, an example sentence, a question and two helper words"> | <img src="docs/feedback.jpg" width="280" alt="Feedback with the text, a missing word, a mistake and a better phrasing"> |

<sub>The feedback shown is sample data.</sub>

## How a round works

1. **Deal a word.** You get an example sentence. Tap **Get helper words** if you also want a question to get you going and two useful words.
2. **Talk** for 30 seconds, 1, 3 or 5 minutes. You can finish your thought after the timer ends, up to 10 minutes. You can also type.
3. **Press Analyze.** Nothing is sent before that. You get back:
   - the text of what you said, mistakes included. If the AI tidied it up, fix the text and analyze again
   - **answers to your questions**, if you asked "איך אומרים…", switched to English or misunderstood a word
   - **mistakes**, checked a second time to weed out wrong corrections
   - **better ways to say it**, even where you weren't wrong
   - a **lifeline**, a phrase that buys you time to think

Words you save with **+** come back just before you'd forget them. Practiced words don't repeat until you've been through the rest of the deck.

## History and reports

The **History** tab keeps every round with its mistakes, corrections and the text of what you said. Tick the rounds you want and press **Copy report** to get them as plain text, for example for a teacher. You choose whether the text goes in.

To stop saving the text, turn off **Settings → Keep the text of what I say**. Corrections are still saved. History stays in this browser: syncing doesn't move it, but Export and Import do.

## Sync your phone and computer

1. On the device that has your words, open **Settings → Send to another device**.
2. **To a phone:** point its camera at the QR code and open the link. **To a computer:** press **Copy link**, send it to yourself and open it there.
3. The other device shows what it's about to add. After that, **Send back** updates the first device too.

It moves your saved words, lifelines, word list, minutes and streak, and your OpenRouter key if you leave that ticked. Every device keeps its own counters, so syncing in any order, or twice, never counts anything double. A word you deleted on one device comes back if the other one still has it.

A link that holds your key is encrypted and opens only with the code shown next to it. The QR code isn't, so show it only to your own device. There's no server: everything sits in the part of the link after `#`, which browsers don't send anywhere.

An app installed on an iPhone keeps separate data from Safari. Copy the link and paste it inside the app, under **Settings → Get from another device**.

### Share the app with a key

To let someone practice on your credit, tap the version number at the bottom of Settings five times and press **Make a link**. The link holds a key and none of your words. It isn't encrypted, and whoever has it can read the key, so use a separate one with a low limit and delete it on OpenRouter when you're done.

## English or Russian

The app follows your browser's language and uses English if that is neither English nor Russian. The **EN / RU** button at the top switches it. Meanings of the built-in words and the AI's explanations switch too.

## Getting started

1. Create a key at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys). Make a separate one for this app with a low spending limit, and turn off auto top-up.
2. Add credit. OpenRouter only accepts recordings when your balance is at least $0.50. Typed rounds work below that.
3. [Open the app](https://tonvak.github.io/fluent/) and paste your key.

**On your phone:** use Share → Add to Home Screen on iPhone, or Install app in the browser menu on Android. On iPhone, install it before you set it up, because the installed app and Safari keep separate data.

## Use your own words

Open **Words → Paste my words** and put one word or phrase on each line. A meaning and an example are optional:

```
פדיחה
חמקמק - elusive
לפרגן - to be generous with praise - קשה לו לפרגן.
```

If a word has no meaning or example, tap **Get the meaning and helper words** when it comes up. You can edit the list at any time without losing progress, and play from the built-in deck, your list or both.

To get started, paste [`lists/rich.txt`](lists/rich.txt), a list of richer, less basic words.

The built-in deck and this list were written by AI and haven't been reviewed by a native speaker.

## Privacy

- The AI is only used when you tap something: Analyze, a speaker, Get helper words, or a test in Settings.
- Your key, words and progress stay in your browser unless you sync them to another device. Backup files never include the key.
- Recordings and typed answers go to OpenRouter and the model provider only when you press Analyze. Recordings are never stored. The text and corrections are saved in History, only in your browser, and saving the text can be turned off.
- There are no analytics. The only outside services are OpenRouter and Google Fonts.
- Don't say anything private. Model providers have their own data policies.

## Run it locally

You need Node 20.11 or newer. There's nothing to install and no build step.

```
npm start        # http://localhost:8080
npm test
```

The server includes a fake OpenRouter, so you can try everything without a key or credit. Run this in the browser console, reload, and save any text as your key:

```js
localStorage['shotef.baseUrl'] = location.origin + '/mock'
```

The keys `bad`, `broke`, `busy` and `garbled` trigger error cases. Remove the item to go back to the real service.

To host your own copy, fork the repo and go to Settings → Pages → Deploy from a branch → `main`, `/ (root)`.

## How it's built

Plain HTML, CSS and JavaScript modules, with no framework, dependencies or backend.

| File | Job |
| --- | --- |
| `js/api.js` | Every OpenRouter call. To use another address, change `BASE_URL` here and `connect-src` in `index.html` |
| `js/audio.js` | Recording, and conversion to 16 kHz mono WAV |
| `js/prompts.js`, `js/check.js` | Prompts, filtering of corrections and the second check |
| `js/sync.js`, `js/synccode.js`, `js/qr.js` | Sync screens, the contents of a sync link, and drawing QR codes |
| `js/history.js` | History and the report |
| `js/i18n.js`, `js/ru.js` | Language switch and Russian texts, keyed by the English ones |
| `js/tts.js` | Reading words aloud, with a local cache |
| `js/deck.js`, `js/mylist.js` | Word lists and the list editor |
| `js/store.js`, `js/srs.js` | Saved data, backups, word picking and the forgetting curve |
| `js/play.js`, `js/views.js`, `js/settings.js`, `js/onboarding.js` | Screens |
| `sw.js` | Offline support. Add new files to its `SHELL` list |

**Debug panel:** tap the version number at the bottom of Settings five times to see the last round's prompts, raw answers, dropped corrections, timing and cost.

**Editing the built-in deck:** run `npm start` and open `http://localhost:8080/scripts/deck-review.html` to delete words. `scripts/build-deck.mjs` adds words from a frequency list and needs OpenRouter credit:

```
OPENROUTER_API_KEY=... node scripts/build-deck.mjs --limit 100   # cheap trial, leaves the deck alone
OPENROUTER_API_KEY=... node scripts/build-deck.mjs --budget 5    # full run, stops at $5
```

## License

The code is under the [MIT License](LICENSE).

`scripts/build-deck.mjs` uses [FrequencyWords](https://github.com/hermitdave/FrequencyWords) by Hermit Dave, built from [OpenSubtitles 2018](http://opus.nlpl.eu/OpenSubtitles2018.php). That list is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), which also applies to words you add with the script.
