// 語義の比較・グルーピング・再取得時のマージ。

import { getLanguage, t } from "../i18n";
import { Sense, SenseCandidate, WordData } from "./types";

// 表示名を持つ品詞（表示名は i18n の core.pos.*）
const KNOWN_POS = new Set(["noun", "verb", "adjective", "adverb", "pronoun", "preposition", "conjunction", "interjection", "determiner", "article", "numeral", "phrase", "idiom", "phrasal verb", "abbreviation", "prefix", "suffix", "other"]);

/** 品詞の表示名（無ければ null） */
function posName(pos: string): string | null {
  const k = pos.toLowerCase();
  return KNOWN_POS.has(k) ? t(`core.pos.${k}`) : null;
}

export const POS_OPTIONS = ["noun", "verb", "adjective", "adverb", "preposition", "conjunction", "pronoun", "phrasal verb", "idiom", "phrase", "interjection", "other"];

/** 日本語: 「名詞（noun）」、英語: 「noun」 */
export function posLabel(pos: string): string {
  const name = posName(pos);
  if (!name) return pos;
  return getLanguage() === "ja" ? `${name}（${pos}）` : name;
}

export function posShort(pos: string): string {
  return posName(pos) ?? pos;
}

export interface PosGroup<T> {
  pos: string;
  senses: T[];
  rest: T[];
}

/** 品詞ごとにまとめ、各品詞の先頭 n 件を代表、残りを rest にする（出現順を保つ） */
export function representativeByPos<T extends { pos: string }>(senses: T[], n = 3): PosGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const s of senses) {
    const k = s.pos || "other";
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(s);
  }
  return [...map.entries()].map(([pos, list]) => ({ pos, senses: list.slice(0, n), rest: list.slice(n) }));
}

/** 日本語訳を比較用のトークン集合に分解（句読点・括弧・空白で区切る） */
export function jaTokens(s: string): Set<string> {
  return new Set(
    s
      .normalize("NFKC")
      .replace(/[（(][^）)]*[）)]/g, (m) => "," + m.slice(1, -1) + ",")
      .split(/[,，、;；/／・\s。「」『』〜~]+/)
      .map((tok) => tok.trim())
      .filter((tok) => tok.length > 0),
  );
}

function normEn(s?: string): string {
  return (s ?? "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

export type DupLevel = "same" | "similar";

export interface DupMatch {
  sense: Sense;
  level: DupLevel;
  reason: string;
}

/**
 * 既存語義と候補の重複を判定する。自動統合はせず、確認用の情報だけ返す。
 * same: 同品詞で訳が完全一致、または英語定義が一致
 * similar: 同品詞で訳のトークンが一部重なる
 */
export function findDuplicateSenses(existing: Sense[], cand: Pick<SenseCandidate, "pos" | "meaning_ja" | "definition_en">): DupMatch[] {
  const out: DupMatch[] = [];
  const cTok = jaTokens(cand.meaning_ja);
  const cDef = normEn(cand.definition_en);
  for (const s of existing) {
    if (cDef && normEn(s.definition_en) === cDef) {
      out.push({ sense: s, level: "same", reason: t("core.dup.sameDefinition") });
      continue;
    }
    if (s.pos !== cand.pos) continue;
    const sTok = jaTokens(s.meaning_ja);
    if (cTok.size === 0 || sTok.size === 0) continue;
    const shared = [...cTok].filter((tok) => sTok.has(tok));
    if (shared.length === cTok.size && shared.length === sTok.size) out.push({ sense: s, level: "same", reason: t("core.dup.samePosMeaning") });
    else if (shared.length > 0) out.push({ sense: s, level: "similar", reason: t("core.dup.overlap", { words: shared.join("，") }) });
  }
  return out;
}

export interface RefetchDiff {
  /** 既存に無い新しい候補（ユーザーが選んで追加する） */
  added: SenseCandidate[];
  /** 既存のAPI語義と一致したため追加不要な候補数 */
  unchanged: number;
  /** 保護される語義（手動追加・編集済み）の数。再取得で一切変更しない */
  protectedCount: number;
}

/**
 * 再取得結果と既存データの差分。既存語義は変更・削除しない方針のため、
 * 返すのは「追加候補」だけ。
 */
export function diffRefetch(data: WordData, fetched: SenseCandidate[]): RefetchDiff {
  const knownDefs = new Set(data.senses.map((s) => normEn(s.definition_en)).filter((d) => d));
  // 英語の定義を持たない候補（Wiktionary日本語版）は「品詞＋元の訳」で照合する
  const jaKey = (pos: string, ja: string) => pos + "|" + [...jaTokens(ja)].join(",");
  const knownJa = new Set(data.senses.flatMap((s) => [s.meaning_ja, s.orig_meaning_ja ?? ""].filter((m) => m).map((m) => jaKey(s.pos, m))));
  const added: SenseCandidate[] = [];
  let unchanged = 0;
  for (const c of fetched) {
    const d = normEn(c.definition_en);
    if ((d && knownDefs.has(d)) || (!d && c.meaning_ja && knownJa.has(jaKey(c.pos, c.meaning_ja)))) unchanged++;
    else added.push(c);
  }
  const protectedCount = data.senses.filter((s) => s.source === "manual" || s.edited).length;
  return { added, unchanged, protectedCount };
}

/** 語義を編集する。API語義を書き換えた場合は edited を立て、ID・カードIDは維持する */
export function editSense(s: Sense, patch: Partial<Pick<Sense, "pos" | "meaning_ja" | "definition_en" | "example_en" | "example_ja" | "user_note" | "suspended">>, at: string): Sense {
  const next: Sense = { ...s };
  const changed: string[] = [];
  for (const [k, v] of Object.entries(patch) as [keyof typeof patch, unknown][]) {
    const cur = (s as unknown as Record<string, unknown>)[k];
    const val = typeof v === "string" ? v.trim() : v;
    if ((cur ?? "") === (val ?? "")) continue;
    changed.push(k);
    if (val === "" || val === undefined || val === false) delete (next as unknown as Record<string, unknown>)[k];
    else (next as unknown as Record<string, unknown>)[k] = val;
  }
  if (!changed.length) return s;
  if (s.source !== "manual" && changed.some((k) => k !== "suspended" && k !== "user_note")) next.edited = true;
  // 辞書の元の訳を残しておき、再取得時に「登録済み」と判定できるようにする
  if (s.source !== "manual" && changed.includes("meaning_ja") && !s.orig_meaning_ja) next.orig_meaning_ja = s.meaning_ja;
  next.updated_at = at;
  return next;
}
