// 復習用の短い例文。対象語（出題する語）を文中で色付けし、その意味を次の画面で答える形式に使う。
// 例文は「ユーザーが登録した文脈 → 辞書の例文 → AI で作成」の順に探す。
// AI で作った例文は <folder>/Examples/<端末ID>.jsonl に保存し、同期で全端末に共有する（再生成しない）。

import { AiConfig, callAI, parseAiJsonArray } from "./ai";
import { HttpFn } from "./http";
import { Sense, WordData } from "./types";

/** 保存形式（1行1件）。同じ語義に複数あれば新しいもの（at が大きい方）を使う */
export interface ExampleEntry {
  sense: string;
  word: string;
  en: string;
  ja?: string;
  /** 文中で色付けする部分（文に現れる通りの綴り。句動詞などは複数） */
  hl: string[];
  model?: string;
  at: string;
  dev: string;
}

export type ExampleSource = "generated" | "context" | "dictionary";

export interface ReviewExample {
  en: string;
  ja?: string;
  /** 色付けする範囲 [開始, 終了) */
  ranges: [number, number][];
  source: ExampleSource;
}

const isWordChar = (c: string | undefined) => !!c && /[A-Za-z0-9'’-]/.test(c);

/** 文の中から parts を順に探し、範囲を返す（大文字小文字は無視・単語の途中には一致させない）。見つからなければ null */
export function findRanges(sentence: string, parts: string[]): [number, number][] | null {
  const lower = sentence.toLowerCase();
  const out: [number, number][] = [];
  let from = 0;
  for (const raw of parts) {
    const p = raw.trim().toLowerCase();
    if (!p) continue;
    let i = lower.indexOf(p, from);
    while (i >= 0 && (isWordChar(sentence[i - 1]) || isWordChar(sentence[i + p.length]))) i = lower.indexOf(p, i + 1);
    if (i < 0) return null;
    out.push([i, i + p.length]);
    from = i + p.length;
  }
  return out.length ? out : null;
}

/** 1語の語形変化の候補（簡易）。辞書・文脈の例文で対象語を探すために使う */
export function inflectedForms(word: string): string[] {
  const w = word.toLowerCase();
  const out = new Set([w]);
  const cons = (c: string) => /[bcdfghjklmnpqrstvwxz]/.test(c);
  const last = w[w.length - 1];
  const stemE = w.endsWith("e") ? w.slice(0, -1) : w;
  if (last === "y" && cons(w[w.length - 2])) {
    out.add(w.slice(0, -1) + "ies");
    out.add(w.slice(0, -1) + "ied");
  }
  out.add(/(s|x|z|ch|sh)$/.test(w) ? w + "es" : w + "s");
  out.add(w.endsWith("e") ? w + "d" : w + "ed");
  out.add(stemE + "ing");
  if (cons(last) && /[aeiou]/.test(w[w.length - 2] ?? "") && !/[aeiou]/.test(w[w.length - 3] ?? "a") && w.length <= 5) {
    out.add(w + last + "ed");
    out.add(w + last + "ing");
  }
  return [...out];
}

/** 登録語（句を含む）を文の中で探す。句は「~」「x」などの穴を除いた語ごとに探す */
export function locateWord(sentence: string, word: string): [number, number][] | null {
  const tokens = word
    .split(/\s+/)
    .map((t) => t.replace(/[~〜…]/g, "").trim())
    .filter((t) => t && !/^(x|sth|sb|one's|someone|something|a|an|the)$/i.test(t));
  // be 動詞は活用が不規則なので外す（be subject to → subject to）
  if (tokens.length > 1 && tokens[0].toLowerCase() === "be") tokens.shift();
  if (!tokens.length) return null;
  const exact = findRanges(sentence, [tokens.join(" ")]);
  if (exact) return exact;
  // 先頭語（動詞が多い）だけ語形変化を許す: carry out → carried out
  for (const form of inflectedForms(tokens[0])) {
    const r = findRanges(sentence, tokens.length > 1 ? [form + " " + tokens.slice(1).join(" ")] : [form]);
    if (r) return r;
    if (tokens.length > 1) {
      const split = findRanges(sentence, [form, ...tokens.slice(1)]);
      if (split && split[split.length - 1][1] - split[0][0] <= 40) return split;
    }
  }
  return null;
}

const wordCount = (s: string) => s.trim().split(/\s+/).length;

/** 復習に使う例文を選ぶ。保存済みの作成例文 → 短い登録文脈 → 辞書の例文 */
export function pickExample(data: WordData, sense: Sense, stored?: ExampleEntry): ReviewExample | null {
  if (stored) {
    const ranges = findRanges(stored.en, stored.hl) ?? locateWord(stored.en, data.word);
    if (ranges) return { en: stored.en, ja: stored.ja, ranges, source: "generated" };
  }
  // 文脈は語義に紐づいていないので、語義が1つだけの語に限る
  if (data.senses.length === 1) {
    for (const c of data.contexts) {
      if (wordCount(c.sentence) > 25) continue;
      const ranges = locateWord(c.sentence, data.word);
      if (ranges) return { en: c.sentence, ja: c.translation, ranges, source: "context" };
    }
  }
  if (sense.example_en && wordCount(sense.example_en) <= 25) {
    const ranges = locateWord(sense.example_en, data.word);
    if (ranges) return { en: sense.example_en, ja: sense.example_ja, ranges, source: "dictionary" };
  }
  return null;
}

/** 文を [テキスト, 色付けするか] の列に分ける */
export function splitByRanges(sentence: string, ranges: [number, number][]): [string, boolean][] {
  const out: [string, boolean][] = [];
  let pos = 0;
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    if (a < pos) continue;
    if (a > pos) out.push([sentence.slice(pos, a), false]);
    out.push([sentence.slice(a, b), true]);
    pos = b;
  }
  if (pos < sentence.length) out.push([sentence.slice(pos), false]);
  return out;
}

// ---- AI で作成 ----

export interface ExampleRequest {
  word: string;
  pos: string;
  meaning_ja: string;
  definition_en?: string;
}

export interface GeneratedExample {
  index: number;
  en: string;
  ja: string;
  hl: string[];
}

export function buildExamplePrompt(items: ExampleRequest[]): string {
  const input = items.map((it, i) => ({ index: i, word: it.word, pos: it.pos, meaning: it.meaning_ja, definition: it.definition_en ?? "" }));
  return [
    "英単語学習カード用に、各語の短い英語の例文を1つずつ作ってください。",
    "規則:",
    "- 必ず指定された意味（meaning）で使う。別の意味で使わない。",
    "- 6〜14語の自然な英文。日常・ビジネス（TOEIC程度）の場面。固有名詞は避ける。",
    "- 対象語は文中に1回だけ。活用形（過去形・複数形など）にしてよい。句の「~」「x」には適切な語を入れる。",
    "- 前後の文脈から意味が推測できる文にする。対象語を説明する文（\"X means ...\"）にはしない。",
    "- hl には文中に現れる対象語の部分を、文に書かれた通りの綴りで入れる（句が離れていれば複数要素。例: [\"carried\", \"out\"]）。",
    "- ja は例文の自然な日本語訳。",
    "- 出力は JSON 配列のみ。各要素は {\"index\": number, \"en\": string, \"ja\": string, \"hl\": string[]}。",
    "入力:",
    JSON.stringify(input),
  ].join("\n");
}

/** 応答を検証。hl が文中に見つからない例文は捨てる */
export function parseExampleResponse(text: string, count: number): GeneratedExample[] {
  const v = parseAiJsonArray(text);
  const out = new Map<number, GeneratedExample>();
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const index = Number(r.index);
    if (!Number.isInteger(index) || index < 0 || index >= count || out.has(index)) continue;
    const en = typeof r.en === "string" ? r.en.trim().slice(0, 300) : "";
    const ja = typeof r.ja === "string" ? r.ja.trim().slice(0, 300) : "";
    const hl = (Array.isArray(r.hl) ? r.hl : typeof r.hl === "string" ? [r.hl] : []).filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 4);
    if (!en || !hl.length || !findRanges(en, hl)) continue;
    out.set(index, { index, en, ja, hl });
  }
  return [...out.values()];
}

export async function generateExamples(http: HttpFn, ai: AiConfig, items: ExampleRequest[]): Promise<GeneratedExample[]> {
  if (!items.length) return [];
  const text = await callAI(http, ai, buildExamplePrompt(items));
  return parseExampleResponse(text, items.length);
}

export function parseExampleLines(text: string): ExampleEntry[] {
  const out: ExampleEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as ExampleEntry;
      if (e && typeof e.sense === "string" && typeof e.en === "string" && Array.isArray(e.hl)) out.push(e);
    } catch {
      // 同期途中などで壊れた行は飛ばす
    }
  }
  return out;
}
