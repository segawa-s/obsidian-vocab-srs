// 単語ノート（Markdown）の読み書き。
// 正本データは本文中の ```vocab コードブロック（JSON）に置く。
// JSON文字列は改行を含まないため、データ中の行が ``` で始まりフェンスを壊すことはない。
// フロントマターは Bases / 検索用の「要約」で、プラグインが正本から再生成する。

import { t } from "../i18n";
import { Sense, SenseCandidate, WordContext, WordData, SCHEMA_VERSION } from "./types";
import { normalizeWord } from "./normalize";
import { newId, nowIso } from "./ids";
import { representativeByPos } from "./senses";

const BLOCK_RE = /^```vocab[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/m;

export class VocabParseError extends Error {}

export interface ExtractResult {
  data: WordData;
  start: number;
  end: number;
}

/** ノート本文から単語データを取り出す。ブロックが無ければ null、壊れていれば例外 */
export function extractData(content: string): ExtractResult | null {
  const m = BLOCK_RE.exec(content);
  if (!m) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(m[1]);
  } catch (e) {
    throw new VocabParseError(t("core.err.blockJson", { msg: (e as Error).message }));
  }
  return { data: coerceWordData(raw), start: m.index, end: m.index + m[0].length };
}

export function serializeBlock(data: WordData): string {
  return "```vocab\n" + JSON.stringify(data, null, 2) + "\n```";
}

/** ブロック部分だけを差し替える。ブロック外の本文（ユーザーのメモ等）は一切変更しない */
export function replaceData(content: string, data: WordData): string {
  const m = BLOCK_RE.exec(content);
  const block = serializeBlock(data);
  if (!m) return content.replace(/\s*$/, "") + "\n\n" + block + "\n";
  return content.slice(0, m.index) + block + content.slice(m.index + m[0].length);
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}

function strArr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
}

/** 手編集などで欠けた項目を補い、型を揃える。不明なキーは捨てずに残す */
export function coerceWordData(raw: unknown): WordData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new VocabParseError(t("core.err.blockNotObject"));
  const r = raw as Record<string, unknown>;
  const word = str(r.word);
  if (!word) throw new VocabParseError(t("core.err.noWord"));
  const created = str(r.created_at) ?? nowIso();
  const senses: Sense[] = (Array.isArray(r.senses) ? r.senses : [])
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    .map((s) => ({
      ...s,
      id: str(s.id) ?? newId("s"),
      pos: str(s.pos) ?? "other",
      meaning_ja: typeof s.meaning_ja === "string" ? s.meaning_ja : "",
      source: s.source === "api" || s.source === "ai" ? s.source : "manual",
      card_id: str(s.card_id) ?? newId("c"),
      created_at: str(s.created_at) ?? created,
      updated_at: str(s.updated_at) ?? created,
    }));
  const contexts: WordContext[] = (Array.isArray(r.contexts) ? r.contexts : [])
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
    .map((c) => ({
      ...c,
      id: str(c.id) ?? newId("x"),
      sentence: typeof c.sentence === "string" ? c.sentence : "",
      registered_at: str(c.registered_at) ?? created,
    }));
  return {
    ...r,
    schema: typeof r.schema === "number" ? r.schema : SCHEMA_VERSION,
    word,
    normalized_word: normalizeWord(str(r.normalized_word) ?? word),
    categories: strArr(r.categories),
    senses,
    contexts,
    created_at: created,
    updated_at: str(r.updated_at) ?? created,
  };
}

export function senseFromCandidate(c: SenseCandidate, at = nowIso()): Sense {
  const s: Sense = {
    id: newId("s"),
    pos: c.pos.trim() || "other",
    meaning_ja: c.meaning_ja.trim(),
    source: c.source,
    card_id: newId("c"),
    created_at: at,
    updated_at: at,
  };
  if (c.definition_en?.trim()) s.definition_en = c.definition_en.trim();
  if (c.example_en?.trim()) s.example_en = c.example_en.trim();
  if (c.example_ja?.trim()) s.example_ja = c.example_ja.trim();
  if (c.user_note?.trim()) s.user_note = c.user_note.trim();
  if (c.source_info) s.source_info = c.source_info;
  if (c.source !== "manual" && c.orig_meaning_ja && c.orig_meaning_ja.trim() !== s.meaning_ja) {
    s.orig_meaning_ja = c.orig_meaning_ja.trim();
    s.edited = true;
  }
  return s;
}

export interface NewWordInput {
  word: string;
  pronunciation?: string;
  audio?: string;
  categories?: string[];
  senses: SenseCandidate[];
  context?: Omit<WordContext, "id" | "registered_at">;
  apiFetched?: boolean;
}

export function newWordData(input: NewWordInput): WordData {
  const at = nowIso();
  const data: WordData = {
    schema: SCHEMA_VERSION,
    word: input.word.trim(),
    normalized_word: normalizeWord(input.word),
    categories: input.categories ?? [],
    senses: input.senses.map((c) => senseFromCandidate(c, at)),
    contexts: [],
    created_at: at,
    updated_at: at,
  };
  if (input.pronunciation) data.pronunciation = input.pronunciation;
  if (input.audio) data.audio = input.audio;
  if (input.apiFetched) data.api_fetched_at = at;
  if (input.context && input.context.sentence.trim()) data.contexts.push(makeContext(input.context, at));
  return data;
}

export function makeContext(c: Omit<WordContext, "id" | "registered_at">, at = nowIso()): WordContext {
  const ctx: WordContext = { id: newId("x"), sentence: c.sentence.trim(), registered_at: at };
  if (c.translation?.trim()) ctx.translation = c.translation.trim();
  if (c.note?.trim()) ctx.note = c.note.trim();
  if (c.category?.trim()) ctx.category = c.category.trim();
  return ctx;
}

/** フロントマターに書く要約（Bases・検索用）。正本は常にブロック側 */
export function frontmatterSummary(data: WordData): Record<string, unknown> {
  const pos = [...new Set(data.senses.map((s) => s.pos))];
  const meanings = representativeByPos(data.senses, 1)
    .flatMap((g) => g.senses.map((s) => s.meaning_ja))
    .filter((m) => m)
    .slice(0, 3);
  const fm: Record<string, unknown> = {
    word: data.word,
    normalized_word: data.normalized_word,
    pos,
    meanings,
    categories: data.categories,
    sense_count: data.senses.length,
    created_at: data.created_at,
    updated_at: data.updated_at,
  };
  if (data.pronunciation) fm.pronunciation = data.pronunciation;
  return fm;
}

const SUMMARY_KEYS = ["word", "normalized_word", "pos", "meanings", "categories", "sense_count", "created_at", "updated_at", "pronunciation"];

/** processFrontMatter 内で使う。要約キーだけを更新し、他のキーは触らない */
export function applySummary(fm: Record<string, unknown>, data: WordData): void {
  const sum = frontmatterSummary(data);
  for (const k of SUMMARY_KEYS) {
    if (k in sum) fm[k] = sum[k];
    else delete fm[k];
  }
  const tags = Array.isArray(fm.tags) ? (fm.tags as unknown[]).map(String) : typeof fm.tags === "string" ? [fm.tags] : [];
  if (!tags.includes("vocab")) tags.push("vocab");
  fm.tags = tags;
}

function yamlValue(v: unknown): string {
  if (Array.isArray(v)) return v.length ? "\n" + v.map((x) => `  - ${JSON.stringify(String(x))}`).join("\n") : " []";
  if (typeof v === "number") return " " + String(v);
  return " " + JSON.stringify(String(v));
}

/** 新規ノート全文。JSON文字列表記はYAMLのダブルクォート文字列としても有効 */
export function buildNewNote(data: WordData): string {
  const fm = { ...frontmatterSummary(data), tags: ["vocab"] };
  const lines = Object.entries(fm).map(([k, v]) => `${k}:${yamlValue(v)}`);
  return `---\n${lines.join("\n")}\n---\n\n${serializeBlock(data)}\n\n## メモ\n\n`;
}
