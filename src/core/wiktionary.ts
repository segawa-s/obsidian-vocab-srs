// Wiktionary から日本語訳を取得する（無料・APIキー不要・CC BY-SA）。
// ① 日本語版 Wiktionary の英語項目（品詞ごとの日本語の語義）
// ② ①に無ければ、英語版 Wiktionary の翻訳表（Japanese 行）
// どちらも MediaWiki API で wikitext を取得し、テンプレートを簡易展開して取り出す。

import { t } from "../i18n";
import { ApiError, HttpFn, safeRequest } from "./http";
import { SenseCandidate } from "./types";
import { nowIso } from "./ids";

export const JA_WIKT_PROVIDER = "Wiktionary 日本語版";
export const EN_WIKT_PROVIDER = "Wiktionary 英語版（翻訳表）";
const LICENSE = "CC BY-SA 4.0";
// Wikimedia はクライアントの識別を求めている（ブラウザ環境では User-Agent の代わりに Api-User-Agent）
const HEADERS = { "Api-User-Agent": "obsidian-vocab-srs/0.1 (Obsidian plugin)" };

/** 日本語版の品詞見出し（テンプレート名・日本語名）→ 英語の品詞名。{{pron}} は「発音」なので含めない */
const JA_POS: Record<string, string> = {
  noun: "noun",
  名詞: "noun",
  verb: "verb",
  動詞: "verb",
  adj: "adjective",
  adjective: "adjective",
  形容詞: "adjective",
  adv: "adverb",
  adverb: "adverb",
  副詞: "adverb",
  prep: "preposition",
  preposition: "preposition",
  前置詞: "preposition",
  conj: "conjunction",
  conjunction: "conjunction",
  接続詞: "conjunction",
  pronoun: "pronoun",
  代名詞: "pronoun",
  interj: "interjection",
  interjection: "interjection",
  間投詞: "interjection",
  感動詞: "interjection",
  phrase: "phrase",
  成句: "phrase",
  idiom: "idiom",
  慣用句: "idiom",
  句動詞: "phrasal verb",
  abbr: "abbreviation",
  略語: "abbreviation",
  prefix: "prefix",
  接頭辞: "prefix",
  suffix: "suffix",
  接尾辞: "suffix",
  article: "article",
  冠詞: "article",
  det: "determiner",
  限定詞: "determiner",
  num: "numeral",
  数詞: "numeral",
};

const EN_POS: Record<string, string> = {
  noun: "noun",
  verb: "verb",
  adjective: "adjective",
  adverb: "adverb",
  preposition: "preposition",
  conjunction: "conjunction",
  pronoun: "pronoun",
  interjection: "interjection",
  phrase: "phrase",
  "prepositional phrase": "phrase",
  idiom: "idiom",
  determiner: "determiner",
  article: "article",
  numeral: "numeral",
  prefix: "prefix",
  suffix: "suffix",
};

/** テンプレート1個（中身に {{ }} を含まない）を文字列に展開する */
function expandTemplate(inner: string): string {
  const parts = inner.split("|").map((s) => s.trim());
  const name = parts[0].toLowerCase();
  const pos = parts.slice(1).filter((p) => !/^[a-z_]+=/i.test(p)); // 名前付き引数は無視
  switch (name) {
    case "おくりがな": // 漢|送り|読み
      return (pos[0] ?? "") + (pos[1] ?? "");
    case "おくりがな2": // 漢|かな|送り|読み
      return (pos[0] ?? "") + (pos[2] ?? "");
    case "おくりがな3": // 漢1|かな1|送り1|漢2|かな2|送り2|読み
      return (pos[0] ?? "") + (pos[2] ?? "") + (pos[3] ?? "") + (pos[5] ?? "");
    case "ふりがな":
    case "ruby":
    case "w":
      return pos[0] ?? "";
    case "l":
    case "lang":
    case "m":
      return pos[1] ?? "";
    default:
      return ""; // context / lb / label / gloss などの付加情報は落とす
  }
}

/** wikitext の1行を表示用テキストにする */
export function cleanWikiText(line: string): string {
  let s = line
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref[^>]*\/>/g, "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, "");
  for (let i = 0; i < 10 && /\{\{[^{}]*\}\}/.test(s); i++) s = s.replace(/\{\{([^{}]*)\}\}/g, (_m, inner: string) => expandTemplate(inner));
  s = s
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/'''?/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return s
    .replace(/[。．.\s]+$/, "")
    .replace(/[、。]/g, "，")
    .replace(/^[，\s]+/, "");
}

/** レベル2見出し（== 言語 ==）で区切り、条件に合うセクションの本文を返す */
function languageSection(wikitext: string, isTarget: (heading: string) => boolean): string | null {
  const re = /^==([^=].*?[^=]|[^=])==\s*$/gm;
  const heads: { idx: number; end: number; title: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(wikitext))) heads.push({ idx: m.index, end: m.index + m[0].length, title: m[1].trim() });
  for (let i = 0; i < heads.length; i++) {
    if (isTarget(heads[i].title)) return wikitext.slice(heads[i].end, i + 1 < heads.length ? heads[i + 1].idx : undefined);
  }
  return null;
}

/** 見出し（=== {{verb}} === / ===動詞=== など）から品詞を判定 */
function headingPos(title: string, table: Record<string, string>): string | null {
  const head = title.trim();
  const tm = /^\{\{\s*([^|}]+)/.exec(head);
  const key = (tm ? tm[1] : head).trim().toLowerCase();
  return table[key] ?? null;
}

export function parseJaWiktionary(word: string, wikitext: string): SenseCandidate[] {
  const sec = languageSection(wikitext, (h) => /^(\{\{\s*(L\|)?en\s*\}\}|英語)$/i.test(h));
  if (!sec) return [];
  const at = nowIso();
  const out: SenseCandidate[] = [];
  let pos: string | null = null;
  for (const line of sec.split(/\r?\n/)) {
    const h = /^(={3,})\s*(.+?)\s*\1\s*$/.exec(line);
    if (h) {
      pos = headingPos(h[2], JA_POS);
      continue;
    }
    if (!pos || !/^#(?![:*#])/.test(line)) continue;
    const meaning = cleanWikiText(line.slice(1));
    if (!meaning) continue;
    out.push({
      pos,
      meaning_ja: meaning,
      source: "api",
      source_info: { provider: JA_WIKT_PROVIDER, url: `https://ja.wiktionary.org/wiki/${encodeURIComponent(word)}`, license: LICENSE, fetched_at: at },
    });
  }
  return out;
}

/** 英語版の翻訳表から Japanese 行を取り出す。サブページ参照があれば needsSubpage を返す */
export function parseEnTranslations(word: string, wikitext: string, isSubpage = false): { candidates: SenseCandidate[]; needsSubpage: boolean } {
  const sec = isSubpage ? wikitext : languageSection(wikitext, (h) => h === "English");
  if (!sec) return { candidates: [], needsSubpage: false };
  const at = nowIso();
  const out: SenseCandidate[] = [];
  let pos: string | null = null;
  let gloss = "";
  let needsSubpage = false;
  for (const line of sec.split(/\r?\n/)) {
    const h = /^(={3,})\s*(.+?)\s*\1\s*$/.exec(line);
    if (h) {
      const p = headingPos(h[2], EN_POS);
      if (p) pos = p;
      continue;
    }
    const tt = /\{\{\s*trans-top\s*\|([^}]*)\}\}/.exec(line);
    if (tt) {
      gloss = tt[1].split("|").filter((x) => !x.includes("="))[0]?.trim() ?? "";
      continue;
    }
    if (/\{\{\s*(see translation subpage|trans-see)/.test(line)) needsSubpage = true;
    const ja = /^\*+\s*Japanese\s*:(.*)$/.exec(line);
    if (!ja || !pos) continue;
    const terms = [...ja[1].matchAll(/\{\{\s*tt?\+?\s*\|\s*ja\s*\|([^|}]+)/g)].map((x) => x[1].trim()).filter((x) => x);
    if (!terms.length) continue;
    out.push({
      pos,
      meaning_ja: [...new Set(terms)].join("，"),
      definition_en: gloss || undefined,
      source: "api",
      source_info: { provider: EN_WIKT_PROVIDER, url: `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}#Translations`, license: LICENSE, fetched_at: at },
    });
  }
  return { candidates: out, needsSubpage };
}

async function fetchWikitext(http: HttpFn, host: string, page: string): Promise<string | null> {
  const params = new URLSearchParams({ action: "parse", page, prop: "wikitext", format: "json", formatversion: "2", redirects: "1" });
  const res = await safeRequest(http, { url: `https://${host}/w/api.php?${params.toString()}`, headers: HEADERS });
  if (res.status === 429) throw new ApiError("rate_limit", t("core.err.wiktRateLimit"));
  if (res.status < 200 || res.status >= 300) throw new ApiError("http", t("core.err.wiktHttp", { status: res.status }));
  let json: { error?: { code?: string }; parse?: { wikitext?: string } };
  try {
    json = JSON.parse(res.text) as typeof json;
  } catch {
    throw new ApiError("bad_response", t("core.err.wiktParse"));
  }
  if (json.error) return null; // missingtitle など
  return json.parse?.wikitext ?? null;
}

export interface JaResult {
  candidates: SenseCandidate[];
  provider: string | null;
}

/** 日本語版 → 英語版翻訳表 の順に日本語訳を探す */
export async function fetchJapanese(http: HttpFn, word: string, useEnglishFallback = true): Promise<JaResult> {
  const ja = await fetchWikitext(http, "ja.wiktionary.org", word);
  const jaC = ja ? parseJaWiktionary(word, ja) : [];
  if (jaC.length || !useEnglishFallback) return { candidates: jaC, provider: jaC.length ? JA_WIKT_PROVIDER : null };
  const en = await fetchWikitext(http, "en.wiktionary.org", word);
  if (!en) return { candidates: [], provider: null };
  const r = parseEnTranslations(word, en);
  if (!r.candidates.length && r.needsSubpage) {
    const sub = await fetchWikitext(http, "en.wiktionary.org", `${word}/translations`);
    if (sub) return { candidates: parseEnTranslations(word, sub, true).candidates, provider: EN_WIKT_PROVIDER };
  }
  return { candidates: r.candidates, provider: r.candidates.length ? EN_WIKT_PROVIDER : null };
}
