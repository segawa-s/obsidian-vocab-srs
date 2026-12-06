// 復習用例文を API を使わずに用意するための補助ツール。
//   export <Vault> <出力フォルダ> [分割数] : 例文の無い語義を JSON に書き出す（分割）
//   merge  <Vault> <入力jsonl...>          : 入力（{sense,en,ja,hl}）を検証し、<Vault>/Vocabulary/Examples/manual.jsonl に追記
// 検証は復習画面と同じ（hl が文中に見つかるか）。不合格の行は表示して捨てる。

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { join } from "path";
import { extractData } from "../src/core/noteFormat";
import { ExampleEntry, findRanges, parseExampleLines, pickExample } from "../src/core/examples";
import { WordData } from "../src/core/types";

const [mode, vault, ...rest] = process.argv.slice(2);
const wordsDir = join(vault, "Vocabulary", "Words");
const exDir = join(vault, "Vocabulary", "Examples");

function loadWords(): WordData[] {
  return readdirSync(wordsDir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => extractData(readFileSync(join(wordsDir, f), "utf8"))?.data)
    .filter((d): d is WordData => !!d);
}

function loadStored(): Map<string, ExampleEntry> {
  const m = new Map<string, ExampleEntry>();
  if (!existsSync(exDir)) return m;
  for (const f of readdirSync(exDir).filter((x) => x.endsWith(".jsonl")))
    for (const e of parseExampleLines(readFileSync(join(exDir, f), "utf8"))) {
      const cur = m.get(e.sense);
      if (!cur || cur.at < e.at) m.set(e.sense, e);
    }
  return m;
}

if (mode === "export") {
  const [outDir, partsRaw] = rest;
  const parts = Number(partsRaw ?? 1);
  const stored = loadStored();
  const jobs: { sense: string; word: string; pos: string; meaning: string; definition?: string; others?: string }[] = [];
  for (const d of loadWords())
    for (const s of d.senses) {
      if (s.suspended || !s.meaning_ja.trim()) continue;
      if (pickExample(d, s, stored.get(s.id))) continue;
      const others = d.senses.filter((x) => x.id !== s.id).map((x) => x.meaning_ja).join(" / ");
      jobs.push({ sense: s.id, word: d.word, pos: s.pos, meaning: s.meaning_ja, definition: s.definition_en, others: others || undefined });
    }
  mkdirSync(outDir, { recursive: true });
  const size = Math.ceil(jobs.length / parts);
  for (let i = 0; i < parts; i++) writeFileSync(join(outDir, `jobs-${i + 1}.json`), JSON.stringify(jobs.slice(i * size, (i + 1) * size), null, 1));
  console.log(`missing=${jobs.length} parts=${parts} size=${size}`);
} else if (mode === "merge") {
  const valid = new Map<string, string>();
  for (const d of loadWords()) for (const s of d.senses) valid.set(s.id, d.word);
  const out: ExampleEntry[] = [];
  const bad: string[] = [];
  const at = new Date().toISOString();
  for (const file of rest.filter((x) => !x.startsWith("--")))
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      let r: { sense?: string; en?: string; ja?: string; hl?: string[] };
      try {
        r = JSON.parse(line);
      } catch {
        bad.push(`JSON不正: ${line.slice(0, 80)}`);
        continue;
      }
      const word = r.sense ? valid.get(r.sense) : undefined;
      if (!word) bad.push(`語義IDなし: ${line.slice(0, 80)}`);
      else if (!r.en || !Array.isArray(r.hl) || !findRanges(r.en, r.hl)) bad.push(`色付け語が文中に無い: ${line.slice(0, 120)}`);
      else out.push({ sense: r.sense!, word, en: r.en.trim(), ja: r.ja?.trim() || undefined, hl: r.hl, model: "claude", at, dev: "manual" });
    }
  if (rest.includes("--dry-run") === false && out.length) {
    mkdirSync(exDir, { recursive: true });
    appendFileSync(join(exDir, "manual.jsonl"), out.map((e) => JSON.stringify(e)).join("\n") + "\n");
  }
  console.log(`ok=${out.length} bad=${bad.length}`);
  for (const b of bad) console.log("  " + b);
}
