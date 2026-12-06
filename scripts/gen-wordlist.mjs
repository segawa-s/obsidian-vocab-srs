// SCOWL（wordlist-english）からオフライン補完用の語彙リストを生成する。
// レベル10→20→35→40 の順（＝一般的な語ほど先）に並べ、改行区切りの1文字列として埋め込む。
import { readFileSync, writeFileSync } from "fs";

const levels = [10, 20, 35, 40];
const seen = new Set();
const out = [];
const levelCounts = [];
for (const lv of levels) {
  const before = out.length;
  const words = JSON.parse(readFileSync(`node_modules/wordlist-english/english-words-${lv}.json`, "utf8"));
  for (const w of words) {
    // 補完に使うのは小文字の英字（ハイフン・アポストロフィ含む）で2文字以上の語に限定
    if (!/^[a-z][a-z'-]+$/.test(w) || w.endsWith("'s")) continue;
    if (seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  levelCounts.push(out.length - before);
}

const header = `// 自動生成ファイル（npm run gen:wordlist）。編集しないこと。
// Source: SCOWL via wordlist-english (levels ${levels.join(",")}).
// Copyright 2000-2016 by Kevin Atkinson. Permission to use, copy, modify, distribute and sell
// these word lists ... is hereby granted without fee, provided that the above copyright notice
// appears in all copies. See THIRD_PARTY_NOTICES.md.
`;
writeFileSync("src/data/wordlist.generated.ts", `${header}export const WORDLIST = ${JSON.stringify(out.join("\n"))};\n// 各レベル（一般的→まれ）の語数。レベル内はアルファベット順なので、順位ではなくレベルで難易度を判定する\nexport const WORDLIST_LEVELS = ${JSON.stringify(levelCounts)};\n`);
console.log(`${out.length} words`);
