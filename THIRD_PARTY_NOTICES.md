# Third-party notices

## ts-fsrs (MIT)
FSRS scheduling. https://github.com/open-spaced-repetition/ts-fsrs — Copyright (c) open-spaced-repetition.

## SCOWL word lists (via wordlist-english, MIT)
`src/data/wordlist.generated.ts` は SCOWL のレベル 10/20/35/40 から生成しています。

> Copyright 2000-2016 by Kevin Atkinson
>
> Permission to use, copy, modify, distribute and sell these word lists, the associated scripts,
> the output created from the scripts, and its documentation for any purpose is hereby granted
> without fee, provided that the above copyright notice appears in all copies and that both that
> copyright notice and this permission notice appear in supporting documentation. Kevin Atkinson
> makes no representations about the suitability of this array for any purpose. It is provided
> "as is" without express or implied warranty.

## CEFR-J Wordlist 1.5（研究・商用とも無償。出典表示が条件）
`src/data/cefr.generated.ts` の A1〜B2 は次のデータから生成しています（`npm run gen:cefr`、元データは `imports/cefrj/`）。

> The CEFR-J Wordlist Version 1.5. Compiled by Yukio Tono, Tokyo University of Foreign Studies.
> Retrieved via Open Language Profiles (https://github.com/openlanguageprofiles/olp-en-cefrj).
> Copyright Tono Laboratory, TUFS.

## Octanove Vocabulary Profile C1/C2 1.0（CC BY-SA 4.0）
`src/data/cefr.generated.ts` の C1/C2 は Octanove Labs（http://www.octanove.com/）のデータから生成しています。
https://creativecommons.org/licenses/by-sa/4.0/ — 生成した表（cefr.generated.ts のうちこの部分）も同じライセンスで提供します。

表に無い語の難易度は SCOWL の頻度レベルから推定し、画面では「推定」と表示します。

## 外部API（実行時に利用。データは同梱しない）
- Free Dictionary API (https://dictionaryapi.dev/) — 語義データの出典は Wiktionary（CC BY-SA）。各語義の `source_info` に出典URLとライセンスを保存します。
- Datamuse API (https://www.datamuse.com/api/) — 入力補完の候補取得に使用しています。
- Wiktionary 日本語版・英語版（MediaWiki API） — 日本語訳の取得に使用。CC BY-SA 4.0。各語義の `source_info` に出典URLとライセンスを保存します。
- Gemini API (Google) — 任意。APIキーを設定したときだけ、英語の定義・例文の日本語訳に使用。
