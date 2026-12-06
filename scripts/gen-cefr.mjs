// CEFR-J Wordlist 1.5 と Octanove C1/C2 から、単語の CEFR レベル表を生成する。
// 入力: imports/cefrj/*.csv（https://github.com/openlanguageprofiles/olp-en-cefrj）
// 出力: src/data/cefr.generated.ts（"語\t品詞=レベル;品詞=レベル" を改行でつないだ1文字列）
import { readFileSync, writeFileSync } from "fs";

const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];

/** ダブルクォート対応の最小限の CSV パーサ */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

// 品詞名をプラグインの表記（noun/verb/...）に寄せる
const POS = {
  "modal auxiliary": "verb",
  "be-verb": "verb",
  "do-verb": "verb",
  "have-verb": "verb",
  "infinitive-to": "preposition",
  number: "numeral",
  vern: "verb",
};

const table = new Map(); // word -> Map(pos -> levelIndex)
let added = 0;
function load(file, onlyNew) {
  const rows = parseCsv(readFileSync(file, "utf8")).slice(1);
  for (const [head, rawPos, level] of rows) {
    const lv = LEVELS.indexOf((level ?? "").trim().toUpperCase());
    if (lv < 0 || !head) continue;
    const pos = POS[rawPos.trim()] ?? (rawPos.trim() || "other");
    // "a.m./A.M./am/AM" のような別表記は全部登録する
    for (const variant of head.split("/")) {
      const w = variant.trim().toLowerCase();
      if (!/^[a-z][a-z' .-]*$/.test(w)) continue;
      const m = table.get(w) ?? new Map();
      // Octanove は CEFR-J に無い語・品詞だけ補う。同じ語・品詞が複数あれば易しい方
      if (onlyNew && m.has(pos)) continue;
      if (!m.has(pos) || lv < m.get(pos)) m.set(pos, lv);
      table.set(w, m);
      added++;
    }
  }
}
load("imports/cefrj/cefrj-vocabulary-profile-1.5.csv", false);
load("imports/cefrj/octanove-vocabulary-profile-c1c2-1.0.csv", true);

const lines = [...table.entries()]
  .sort(([a], [b]) => (a < b ? -1 : 1))
  .map(([w, m]) => `${w}\t${[...m.entries()].map(([p, lv]) => `${p}=${LEVELS[lv]}`).join(";")}`);

const header = `// 自動生成ファイル（npm run gen:cefr）。編集しないこと。
// Source: CEFR-J Wordlist Version 1.5, compiled by Yukio Tono, Tokyo University of Foreign Studies
//   (via Open Language Profiles, free for research and commercial use with citation), and
//   Octanove Vocabulary Profile C1/C2 1.0 by Octanove Labs (CC BY-SA 4.0). See THIRD_PARTY_NOTICES.md.
`;
writeFileSync("src/data/cefr.generated.ts", `${header}export const CEFR_TABLE = ${JSON.stringify(lines.join("\n"))};\n`);
console.log(`${table.size} words (${added} entries)`);
