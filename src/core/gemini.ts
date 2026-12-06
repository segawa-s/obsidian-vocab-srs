// AI による日本語訳（任意機能）。辞書（Free Dictionary API）の英語の定義と例文を訳すだけで、
// 新しい語義や例文は作らせない。外部送信するのは「単語」と「英語の定義・例文」のみ。
// 呼び出し先（Gemini / DeepSeek など）は ai.ts の AiConfig で切り替える。

import { t } from "../i18n";
import { ApiError, HttpFn } from "./http";
import { AiConfig, callAI, extractGeminiText, parseAiJsonArray } from "./ai";

export { extractGeminiText };
import { SenseCandidate } from "./types";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export interface TranslatedItem {
  index: number;
  meaning_ja: string;
  example_ja?: string;
}

export function buildTranslatePrompt(word: string, cands: SenseCandidate[]): string {
  const items = cands.map((c, i) => ({ index: i, pos: c.pos, definition: c.definition_en ?? "", example: c.example_en ?? "" }));
  return [
    `英単語「${word}」の各語義を日本語に訳してください。`,
    "規則:",
    "- 与えられた英語の定義だけを訳す。新しい語義を追加しない。",
    "- meaning_ja は英和辞典の訳語のように短く（2〜20文字程度）。複数の訳語は全角カンマ「，」で区切る。",
    "- example が空でなければ example_ja に自然な日本語訳を入れる。空なら example_ja は空文字。",
    "- 出力は JSON 配列のみ。各要素は {\"index\": number, \"meaning_ja\": string, \"example_ja\": string}。",
    "入力:",
    JSON.stringify(items),
  ].join("\n");
}

const parseJsonArray = parseAiJsonArray;

const cleanStr = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** 翻訳結果を検証。範囲外のindex・空訳・重複indexは捨てる */
export function parseTranslateResponse(text: string, count: number): TranslatedItem[] {
  const out = new Map<number, TranslatedItem>();
  for (const raw of parseJsonArray(text)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const index = typeof r.index === "number" ? r.index : Number(r.index);
    if (!Number.isInteger(index) || index < 0 || index >= count || out.has(index)) continue;
    const meaning = cleanStr(r.meaning_ja, 120);
    if (!meaning) continue;
    const ex = cleanStr(r.example_ja, 400);
    out.set(index, ex ? { index, meaning_ja: meaning, example_ja: ex } : { index, meaning_ja: meaning });
  }
  if (out.size === 0) throw new ApiError("bad_response", t("core.err.aiNoTranslation"));
  return [...out.values()];
}

export function buildMeaningPrompt(word: string): string {
  return [
    `英単語・英語表現「${word}」は辞書で見つかりませんでした。一般的な英和辞典に載っている主な意味を最大3件挙げてください。`,
    "規則:",
    "- 綴りの揺れ（スペース・ハイフンの有無など）は同じ語として扱ってよい。",
    "- 実在しない語や意味に確信が持てない場合は空配列 [] を返す。推測で意味を作らない。",
    "- 例文は不要。",
    "- pos は英語の品詞名（noun, verb, adjective, adverb, phrase など）。meaning_ja は短い訳語で、複数なら全角カンマ「，」区切り。definition_en は簡潔な英語の定義。",
    "- 出力は JSON 配列のみ。各要素は {\"pos\": string, \"meaning_ja\": string, \"definition_en\": string}。",
  ].join("\n");
}

export function parseMeaningResponse(text: string, model: string): SenseCandidate[] {
  return parseJsonArray(text)
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      pos: cleanStr(r.pos, 30).toLowerCase() || "other",
      meaning_ja: cleanStr(r.meaning_ja, 120),
      definition_en: cleanStr(r.definition_en, 400) || undefined,
      source: "ai" as const,
      source_info: { provider: `AI推定（${model}）・辞書未掲載のため要確認`, translated_by: model, fetched_at: new Date().toISOString() },
    }))
    .filter((c) => c.meaning_ja)
    .slice(0, 3);
}

/** 辞書に無い語の意味を推定させる（品詞・訳・英語定義のみ。例文は作らない） */
export async function generateMeanings(http: HttpFn, ai: AiConfig, word: string): Promise<SenseCandidate[]> {
  const text = await callAI(http, ai, buildMeaningPrompt(word));
  return parseMeaningResponse(text, `${ai.name} ${ai.model}`);
}

/** 候補に日本語訳を埋めた新しい配列を返す（訳が得られなかった候補は meaning_ja 空のまま） */
export async function translateCandidates(http: HttpFn, ai: AiConfig, word: string, cands: SenseCandidate[]): Promise<SenseCandidate[]> {
  if (cands.length === 0) return cands;
  const model = ai.model;
  const text = await callAI(http, ai, buildTranslatePrompt(word, cands));
  const items = parseTranslateResponse(text, cands.length);
  const next = cands.map((c) => ({ ...c }));
  for (const it of items) {
    const c = next[it.index];
    c.meaning_ja = it.meaning_ja;
    if (it.example_ja && c.example_en) c.example_ja = it.example_ja;
    c.source_info = { ...(c.source_info ?? { provider: "unknown" }), translated_by: model };
  }
  return next;
}
