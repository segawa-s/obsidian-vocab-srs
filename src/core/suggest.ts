// 入力補完。①登録済み語（ローカル）②同梱語彙リスト（オフライン）③Datamuse API（オンライン・任意）を統合する。

import { ApiError, HttpFn } from "./http";
import { normalizeWord } from "./normalize";

export interface Suggestion {
  word: string;
  registered: boolean;
  source: "registered" | "wordlist" | "remote";
}

/** 頻度順の語彙リストを、前方一致を二分探索できる形に変換したもの */
export class Wordlist {
  private sorted: string[];
  private rank: Map<string, number>;

  private levelStarts: number[];

  /** @param levels 各頻度レベルの語数（一般的→まれ）。省略時は全体を1レベルとみなす */
  constructor(rankedNewlineSeparated: string, levels?: number[]) {
    const words = rankedNewlineSeparated.split("\n").filter((w) => w);
    this.rank = new Map(words.map((w, i) => [w, i]));
    this.sorted = [...words].sort();
    this.levelStarts = [];
    let acc = 0;
    for (const n of levels ?? [words.length]) {
      this.levelStarts.push(acc);
      acc += n;
    }
  }

  get levelCount(): number {
    return this.levelStarts.length;
  }

  /** 頻度レベル（0が最も一般的）。リストに無ければ undefined */
  levelOf(word: string): number | undefined {
    const r = this.rank.get(word);
    if (r === undefined) return undefined;
    let lv = 0;
    while (lv + 1 < this.levelStarts.length && r >= this.levelStarts[lv + 1]) lv++;
    return lv;
  }

  get size(): number {
    return this.sorted.length;
  }

  /** 頻度順位（0が最も一般的）。リストに無ければ undefined */
  rankOf(word: string): number | undefined {
    return this.rank.get(word);
  }

  /** 前方一致する語を頻度順に最大 limit 件 */
  prefix(p: string, limit: number): string[] {
    let lo = 0;
    let hi = this.sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.sorted[mid] < p) lo = mid + 1;
      else hi = mid;
    }
    const hits: string[] = [];
    for (let i = lo; i < this.sorted.length && this.sorted[i].startsWith(p); i++) hits.push(this.sorted[i]);
    hits.sort((a, b) => this.rank.get(a)! - this.rank.get(b)!);
    return hits.slice(0, limit);
  }
}

/**
 * 候補を統合して並べる。
 * 優先順: 登録済みの前方一致 → 語彙リストの前方一致（頻度順）→ APIの前方一致 → APIの綴り訂正候補
 */
export function mergeSuggestions(input: string, registered: string[], wordlistHits: string[], remote: string[], max: number): Suggestion[] {
  const p = normalizeWord(input);
  if (!p) return [];
  const regSet = new Set(registered);
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  const push = (w: string, source: Suggestion["source"]) => {
    const n = normalizeWord(w);
    if (!n || seen.has(n) || out.length >= max) return;
    seen.add(n);
    out.push({ word: n, registered: regSet.has(n), source: regSet.has(n) ? "registered" : source });
  };
  registered
    .filter((w) => w.startsWith(p))
    .sort((a, b) => (a === p ? -1 : b === p ? 1 : a.length - b.length || a.localeCompare(b)))
    .forEach((w) => push(w, "registered"));
  wordlistHits.forEach((w) => push(w, "wordlist"));
  remote.filter((w) => normalizeWord(w).startsWith(p)).forEach((w) => push(w, "remote"));
  remote.forEach((w) => push(w, "remote"));
  return out;
}

/** Datamuse /sug（無料。2027-02以降はAPIキー必須と告知されているため任意でキーを付与） */
export async function fetchRemoteSuggestions(http: HttpFn, prefix: string, max: number, apiKey?: string): Promise<string[]> {
  const params = new URLSearchParams({ s: prefix, max: String(max) });
  if (apiKey) params.set("key", apiKey);
  const res = await http({ url: `https://api.datamuse.com/sug?${params.toString()}` });
  // キーが必要・無効なとき（2027-02 以降の未設定など）は呼び出し側でオンライン候補を止められるよう例外にする
  if (res.status === 401 || res.status === 403) throw new ApiError("no_key", `Datamuse ${res.status}`);
  if (res.status < 200 || res.status >= 300) return [];
  try {
    const arr = JSON.parse(res.text) as { word?: string }[];
    return Array.isArray(arr) ? arr.map((x) => x.word ?? "").filter((w) => /^[a-z][a-z' -]*$/i.test(w)) : [];
  } catch {
    return [];
  }
}
