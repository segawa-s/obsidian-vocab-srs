// UI の翻訳。t("ns.key", { n: 3 }) で現在の言語の文字列を返す（{n} を置換）。
// 辞書は src/i18n/locales/<ns>.ts（{ en: {...}, ja: {...} }）。キーは自動で "<ns>." が前に付く。
// 単語の意味（meaning_ja）や AI への指示など、UI ではない文字列は翻訳しない。

import { LOCALES } from "./locales";

export type Lang = "en" | "ja";
export const LANGUAGES: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "ja", label: "日本語" },
];

type Dict = Record<string, string>;
const dicts: Record<Lang, Dict> = { en: {}, ja: {} };
for (const [ns, d] of Object.entries(LOCALES)) {
  for (const lang of ["en", "ja"] as Lang[]) {
    for (const [k, v] of Object.entries(d[lang] ?? {})) dicts[lang][`${ns}.${k}`] = v;
  }
}

let current: Lang = "en";

export function setLanguage(lang: Lang): void {
  current = lang === "ja" ? "ja" : "en";
}

export function getLanguage(): Lang {
  return current;
}

/** 現在の言語の文字列。無ければ英語、それも無ければキーそのもの */
export function t(key: string, vars?: Record<string, string | number>): string {
  const s = dicts[current][key] ?? dicts.en[key] ?? key;
  return vars ? s.replace(/\{(\w+)\}/g, (m: string, name: string) => (name in vars ? String(vars[name]) : m)) : s;
}

/** テスト用: 辞書に無いキー・片方の言語にしか無いキーを返す */
export function missingKeys(): { en: string[]; ja: string[] } {
  return {
    en: Object.keys(dicts.ja).filter((k) => !(k in dicts.en)),
    ja: Object.keys(dicts.en).filter((k) => !(k in dicts.ja)),
  };
}
