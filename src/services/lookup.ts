// 語義取得パイプライン。
// 日本語訳: Wiktionary（日本語版 → 英語版の翻訳表）／英語の定義・例文・発音: Free Dictionary API（いずれも無料・キー不要）。
// AI（Gemini / DeepSeek など）が設定されていれば、英語の定義と例文も日本語に訳す（任意）。
// 見つからない語は表記ゆれ（mouth watering → mouth-watering → mouthwatering）を試し、
// それでも無ければ AI に意味（品詞と訳のみ。例文は作らない）を推定させる。
// どちらかが失敗しても、得られた分と警告を返し、手入力で続行できるようにする。

import { ApiError, HttpFn } from "../core/http";
import { fetchDictionary } from "../core/dictionary";
import { fetchJapanese } from "../core/wiktionary";
import { generateMeanings, translateCandidates } from "../core/gemini";
import { AiConfig } from "../core/ai";
import { getLanguage, t } from "../i18n";
import { SenseCandidate } from "../core/types";

export interface LookupOptions {
  /** 日本語版に項目が無いとき、英語版 Wiktionary の翻訳表を使う */
  useEnglishFallback: boolean;
  /** 空なら AI 翻訳しない */
  /** 使える AI の設定（未設定なら null） */
  ai: AiConfig | null;
  maxTranslate: number;
}

export interface LookupResult {
  word: string;
  pronunciation?: string;
  audio?: string;
  /** 日本語訳のある候補（先）＋英語の定義だけの候補（後） */
  candidates: SenseCandidate[];
  warnings: string[];
  dictionaryFound: boolean;
  japaneseFound: boolean;
  /** 通信できなかった */
  offline?: boolean;
  /** 表記ゆれで見つかった場合、元の入力 */
  variantOf?: string;
  /** 辞書に無く、AI が意味を推定した */
  aiGenerated?: boolean;
}

/** スペース・ハイフンの表記ゆれ候補（mouth watering → mouth-watering, mouthwatering） */
export function spellingVariants(word: string): string[] {
  const out: string[] = [];
  if (word.includes(" ")) out.push(word.replace(/ /g, "-"), word.replace(/ /g, ""));
  if (word.includes("-")) out.push(word.replace(/-/g, " "), word.replace(/-/g, ""));
  return [...new Set(out)].filter((v) => v !== word);
}

const cache = new Map<string, LookupResult>();

export function clearLookupCache(): void {
  cache.clear();
}

export async function lookupWord(http: HttpFn, word: string, opts: LookupOptions, useCache = true): Promise<LookupResult> {
  const key = `${getLanguage()}|${word}|${opts.useEnglishFallback}|${opts.ai ? opts.ai.name + "/" + opts.ai.model : ""}`;
  // キャッシュしてよい注意書き（結果そのものは正しいもの）。それ以外の注意書きがあれば次回また調べる
  const benign = new Set([t("services.tooManyDefinitions", { n: opts.maxTranslate })]);
  if (useCache && cache.has(key)) return structuredClone(cache.get(key)!);
  let res = await lookupOnce(http, word, opts);
  if (!res.candidates.length && !res.offline) {
    for (const v of spellingVariants(word)) {
      const r = await lookupOnce(http, v, opts);
      if (r.candidates.length) {
        r.variantOf = word;
        const msg = t("services.variantUsed", { word, variant: v });
        benign.add(msg);
        r.warnings.unshift(msg);
        res = r;
        break;
      }
    }
  }
  if (!res.candidates.length && !res.offline && opts.ai) {
    try {
      const gen = await generateMeanings(http, opts.ai, word);
      if (gen.length) {
        res.candidates = gen;
        res.aiGenerated = true;
        const msg = t("services.aiEstimated", { word, name: opts.ai.name });
        benign.add(msg);
        res.warnings = [msg];
      } else res.warnings.push(t("services.aiNoMeaning", { name: opts.ai.name }));
    } catch (e) {
      res.warnings.push(t("services.aiPrefixed", { message: (e as Error).message }));
    }
  }
  const okToCache = res.candidates.length && res.warnings.every((w) => benign.has(w));
  if (okToCache) cache.set(key, structuredClone(res));
  return res;
}

async function lookupOnce(http: HttpFn, word: string, opts: LookupOptions): Promise<LookupResult> {
  const warnings: string[] = [];
  const res: LookupResult = { word, candidates: [], warnings, dictionaryFound: false, japaneseFound: false };

  const [ja, dict] = await Promise.allSettled([fetchJapanese(http, word, opts.useEnglishFallback), fetchDictionary(http, word)]);
  let offline = false;
  let jaCands: SenseCandidate[] = [];
  let enCands: SenseCandidate[] = [];

  if (ja.status === "fulfilled") {
    jaCands = ja.value.candidates;
    res.japaneseFound = jaCands.length > 0;
  } else {
    const e = ja.reason as ApiError;
    if (e.kind === "offline") offline = true;
    else warnings.push(e.message);
  }

  if (dict.status === "fulfilled") {
    res.dictionaryFound = true;
    res.pronunciation = dict.value.pronunciation;
    res.audio = dict.value.audio;
    enCands = dict.value.candidates;
  } else {
    const e = dict.reason as ApiError;
    if (e.kind === "offline") offline = true;
    else if (e.kind !== "not_found" || !jaCands.length) warnings.push(e.message);
  }

  if (offline && !jaCands.length && !enCands.length) {
    warnings.unshift(t("services.offline"));
    res.offline = true;
    return res;
  }
  if (offline) warnings.push(t("services.partialFailure"));

  // 英語版翻訳表の候補は英語の定義を持つので、同じ定義の英英候補は重複として除く
  const glosses = new Set(jaCands.map((c) => (c.definition_en ?? "").toLowerCase()).filter((g) => g));
  enCands = enCands.filter((c) => !glosses.has((c.definition_en ?? "").toLowerCase()));
  if (opts.ai && enCands.length) {
    const head = enCands.slice(0, opts.maxTranslate);
    try {
      enCands = [...(await translateCandidates(http, opts.ai, word, head)), ...enCands.slice(opts.maxTranslate)];
      if (enCands.length > opts.maxTranslate) warnings.push(t("services.tooManyDefinitions", { n: opts.maxTranslate }));
    } catch (e) {
      warnings.push(t("services.aiTranslateFailed", { message: (e as Error).message }));
    }
  }
  res.candidates = [...jaCands, ...enCands];
  if (ja.status === "fulfilled" && !jaCands.length && !enCands.some((c) => c.meaning_ja))
    warnings.push(t("services.noJapanese"));
  return res;
}
