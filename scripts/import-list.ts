// 単語リスト（TSV）を Vault に一括登録する。プラグインと同じ形式・同じ重複判定でノートを作る。
//   npm run import -- <Vaultのパス> <TSVのパス> [--category TOEIC] [--dry-run]
// TSV: 見出し語<TAB>品詞:意味|品詞:意味…<TAB>メモ（任意）。# で始まる行は無視。
// 既に登録済みの語は、同じ意味（品詞・訳が一致）を除いた語義だけを既存ノートに追記する。

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { join } from "path";
import { buildNewNote, extractData, newWordData, replaceData, senseFromCandidate } from "../src/core/noteFormat";
import { fileNameForWord, isValidWordInput, normalizeWord } from "../src/core/normalize";
import { findDuplicateSenses } from "../src/core/senses";
import { SenseCandidate } from "../src/core/types";

interface Row {
  word: string;
  senses: SenseCandidate[];
  note?: string;
}

function parseTsv(text: string): { rows: Row[]; errors: string[] } {
  const rows = new Map<string, Row>();
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.startsWith("#")) return;
    const [word, sensesRaw, note] = line.split("\t");
    if (!word || !sensesRaw || !isValidWordInput(word)) {
      errors.push(`${i + 1}行目: 読み取れません: ${line}`);
      return;
    }
    const senses: SenseCandidate[] = [];
    for (const part of sensesRaw.split("|")) {
      const m = /^([a-z ]+):(.+)$/.exec(part.trim());
      if (!m) {
        errors.push(`${i + 1}行目: 品詞:意味 の形式ではありません: ${part}`);
        continue;
      }
      senses.push({ pos: m[1].trim(), meaning_ja: m[2].trim(), source: "manual" });
    }
    const key = normalizeWord(word);
    const prev = rows.get(key);
    if (prev) {
      prev.senses.push(...senses);
      if (note) prev.note = [prev.note, note].filter((x) => x).join(" / ");
    } else rows.set(key, { word: word.trim(), senses, note: note?.trim() || undefined });
  });
  return { rows: [...rows.values()], errors };
}

function main(): void {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry-run");
  const ci = args.indexOf("--category");
  const category = ci >= 0 ? args[ci + 1] : undefined;
  const [vault, tsv] = args.filter((a, i) => !a.startsWith("--") && i !== ci + 1);
  if (!vault || !tsv) throw new Error("usage: import-list <vault> <tsv> [--category X] [--dry-run]");

  let folder = "Vocabulary";
  const dataJson = join(vault, ".obsidian", "plugins", "vocab-srs", "data.json");
  if (existsSync(dataJson)) folder = JSON.parse(readFileSync(dataJson, "utf8")).folder ?? folder;
  const dir = join(vault, folder, "Words");

  // 既存ノートの索引
  const existing = new Map<string, string>();
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".md"))) {
      try {
        const ex = extractData(readFileSync(join(dir, f), "utf8"));
        if (ex) existing.set(ex.data.normalized_word, join(dir, f));
      } catch {
        console.warn(`読み込めないノートをスキップ: ${f}`);
      }
    }
  }

  const { rows, errors } = parseTsv(readFileSync(tsv, "utf8"));
  errors.forEach((e) => console.warn(e));
  if (!dry && !existsSync(dir)) mkdirSync(dir, { recursive: true });

  let created = 0;
  let merged = 0;
  let skippedSenses = 0;
  let cards = 0;
  for (const r of rows) {
    const norm = normalizeWord(r.word);
    const path = existing.get(norm);
    if (path) {
      const content = readFileSync(path, "utf8");
      const ex = extractData(content)!;
      const d = ex.data;
      const add = r.senses.filter((c) => {
        const dup = findDuplicateSenses(d.senses, c).some((m) => m.level === "same");
        if (dup) skippedSenses++;
        return !dup;
      });
      if (category && !d.categories.includes(category)) d.categories.push(category);
      d.senses.push(...add.map((c) => senseFromCandidate(c)));
      if (r.note && !(d.note ?? "").includes(r.note)) d.note = [d.note, r.note].filter((x) => x).join(" / ");
      d.updated_at = new Date().toISOString();
      cards += add.length;
      merged++;
      if (!dry) writeFileSync(path, replaceData(content, d), "utf8");
      console.log(`追記: ${r.word}（+${add.length}語義）`);
      continue;
    }
    const data = newWordData({ word: r.word, categories: category ? [category] : [], senses: r.senses });
    if (r.note) data.note = r.note;
    const base = fileNameForWord(norm);
    let file = join(dir, `${base}.md`);
    for (let i = 2; existsSync(file); i++) file = join(dir, `${base} (${i}).md`);
    if (!dry) writeFileSync(file, buildNewNote(data), "utf8");
    existing.set(norm, file);
    created++;
    cards += data.senses.length;
  }
  console.log(`${dry ? "[dry-run] " : ""}新規 ${created}語 / 追記 ${merged}語 / 重複でスキップした語義 ${skippedSenses} / 追加カード ${cards}枚 / エラー ${errors.length}件 → ${dir}`);
}

main();
