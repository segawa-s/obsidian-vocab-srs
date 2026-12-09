# Vocabit — vocabulary flashcards with spaced repetition (SRS) for Obsidian

Build an English vocabulary notebook inside Obsidian and review it as flashcards with FSRS spaced repetition. Formerly named *Vocab SRS*.

Each word is a normal Markdown note in your vault. Vocabit looks up meanings, warns you about duplicates, shows how difficult a word is (CEFR A1–C2), and schedules reviews so you see each word right before you would forget it.

> **Current scope:** meanings are looked up **in Japanese** (from Japanese Wiktionary and the translation tables of English Wiktionary). The plugin is therefore most useful for Japanese speakers learning English today. The interface is available in English and Japanese. More meaning languages are planned.

*Keywords: vocabulary, flashcards, spaced repetition, SRS, FSRS, Anki-style review, English learning, word list, dictionary, CEFR, 英単語, 単語帳.*

日本語の説明は [README.ja.md](README.ja.md) にあります。

## Features

- **Add words fast** — type two letters and pick from suggestions (your words, a bundled list of about 40,000 words, and optional online suggestions).
- **Duplicate detection** — if a word or a similar meaning is already saved, you are told before anything is written. New meanings are appended to the existing note instead of creating a second file.
- **Dictionary lookup** — meanings by part of speech from Wiktionary, plus English definitions, examples and pronunciation from the Free Dictionary API. Everything stays editable, and your own meanings are never overwritten by a later lookup.
- **CEFR difficulty** — the answer page shows the word's level (A1–C2) from the CEFR-J Wordlist and the Octanove C1/C2 list. Words not in those lists get an estimated level, clearly marked as "Estimated".
- **FSRS reviews** — one flashcard per meaning, scheduled by [FSRS](https://github.com/open-spaced-repetition/ts-fsrs). Quiz with the word alone, or with a short example sentence where the word is highlighted.
- **Low-stress scheduling** — a missed card comes back once, 10 minutes later, instead of looping; review dates are spread so they don't pile up on one day; a daily review limit carries the rest over to the next days and reduces new cards when you are behind.
- **Optional AI** — with your own API key (Gemini, OpenAI, DeepSeek, Groq, OpenRouter, a local Ollama, or any OpenAI-compatible server) it can translate English definitions and write example sentences. Everything else works without any key.
- **Decks** — keep words in separate decks and switch on the dashboard; a review shows only the cards of the selected deck. Deck names can be changed in the settings. *Decks 2 and later require Pro (paid, see below).*
- **Keyboard shortcuts on desktop** — on the dashboard, press Enter to start the review, N to add a word, L for the word list, / to search, 1–9 or ←/→ to switch decks, and ? for the full list. In a review, Space shows the answer and 1–4 rate it; Esc goes back to the dashboard from the review or the word list. Hints are shown on desktop only.
- **Works on desktop and mobile**, and syncs safely: review history is written to one file per device, so two devices never edit the same file.

## Installation

### From Community plugins
Settings → Community plugins → Browse → search for **Vocabit** → Install → Enable.
(Available after the plugin is accepted into the community directory.)

### Manually
1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/segawa-s/obsidian-vocab-srs/releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/vocab-srs/`.
3. Reload Obsidian and enable **Vocabit** under Settings → Community plugins.

## Getting started

1. Open the dashboard from the book icon in the left ribbon, or run the command **Open dashboard**.
2. Choose **Add word**, type a word, pick the meanings you want and save.
3. Choose **Start review**. Tap the card to see the answer, then rate it:
   - **Again** — you didn't remember it.
   - **Hard** — you remembered it, but with difficulty.
   - **Good** — you remembered it.
   - **Easy** — you knew it instantly.

   On a keyboard, press Space to flip and 1–4 to rate.

You can also select a word in any note and run **Add selected word (with its sentence)**; the sentence it appears in is saved as context.

Words are stored in `Vocabulary/Words/` (one note per word). The folder can be changed in the settings.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Language | English | Interface language (English / 日本語). |
| Folder | `Vocabulary` | Where word notes, review logs and the dashboard live. |
| Question format | Example sentence | Quiz with the word alone, or with an example sentence. |
| New cards per day | 20 | |
| Daily review limit | 100 | Reviews beyond this are carried over; new cards are reduced on busy days. 0 = no limit. |
| Desired retention (FSRS) | 0.90 | Higher means more frequent reviews. |
| AI provider and API key | none | Optional. See *Network use* below. |
| Online suggestions (Datamuse) | on | Optional API key. |
| Hide word notes from graph view | on | Adds the Words folder to Obsidian's *Excluded files* (Settings → Files and links), so word notes stay out of the graph view and search. Turning it off removes only that entry. |
| Decks | 1, 2, 3 | Deck names. Deck 1 is free; decks 2 and later need Pro. |
| Pro license key | none | Unlocks decks 2 and later. |

## Free and Pro

Everything in this plugin is free except **decks 2 and later**, which require a paid **Pro** license key. Without Pro you have one deck (deck 1) with no limit on the number of words or reviews.

- The license key is checked **offline** on your device with a public key built into the plugin. Nothing is sent to any server, and no account is needed.
- If Pro is no longer active, words in decks 2 and later are kept in your vault (they are ordinary notes) and become reviewable again when a valid key is entered.
- Pro is not on sale yet; the purchase link will be added here and in the settings.

## Network use

Vocabit works offline for reviewing and editing. It connects to the following services only for the purposes listed. **No telemetry or analytics are collected, and no account is required.**

| Service | When | What is sent |
|---|---|---|
| [Wiktionary](https://www.wiktionary.org/) (Japanese and English, MediaWiki API) | When you look up a word | The word |
| [Free Dictionary API](https://dictionaryapi.dev/) | When you look up a word | The word |
| [Datamuse API](https://www.datamuse.com/api/) | While you type in the add-word box, if *Online suggestions* is on | The letters you have typed (and your Datamuse key, if set) |
| The AI provider you choose (Google Gemini, OpenAI, DeepSeek, Groq, OpenRouter, your own Ollama, or a custom OpenAI-compatible URL) | Only if you set an API key: when looking up a word, and when example sentences are created | The word, its English definitions and examples, and the meanings you saved. Your notes, memos and saved context sentences are not sent. |

Please check each AI provider's terms. For example, Google may use input sent to the free tier of the Gemini API to improve its products.

**Datamuse:** Datamuse has announced that an API key will be required from February 2027. Without a key, suggestions from your own words and the bundled word list keep working; online suggestions simply stop.

## Privacy and data

- All your data is stored in your vault as Markdown notes and JSON Lines files. Nothing is uploaded to a server run by the author.
- API keys are stored in Obsidian's secret storage on each device (not synced). You can choose to store them in the plugin's `data.json` instead; that file is synced with your vault and is plain text.
- The plugin does not read or write files outside your vault.

## Data sources and licenses

- **Wiktionary** content is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each meaning saved from Wiktionary keeps its source URL and license in the note.
- **Free Dictionary API** data comes from Wiktionary (CC BY-SA).
- **CEFR levels:** The CEFR-J Wordlist Version 1.5, compiled by Yukio Tono, Tokyo University of Foreign Studies (free for research and commercial use with citation), and the Octanove Vocabulary Profile C1/C2 by Octanove Labs ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), via [Open Language Profiles](https://github.com/openlanguageprofiles/olp-en-cefrj).
- **Word list for suggestions:** SCOWL by Kevin Atkinson, via `wordlist-english`.
- **Scheduling:** [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) (MIT).

Full notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Development

```bash
npm install
npm test        # vitest
npm run build   # type check + production bundle (main.js)
```

Set `VOCAB_INSTALL_DIR=<vault>/.obsidian/plugins/vocab-srs` to copy the build into a vault automatically. Design notes (in Japanese) are in [docs/DEVELOPMENT.ja.md](docs/DEVELOPMENT.ja.md).

## License

[MIT](LICENSE). Bundled data files keep their own licenses (see above).
