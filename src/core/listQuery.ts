// 全単語一覧の検索・絞り込み・並び替え（純粋関数）

import { Mastery } from "./srs";

export interface WordRow {
  path: string;
  word: string;
  normalized: string;
  pos: string[];
  meaning: string;
  allMeanings: string;
  categories: string[];
  createdAt: string;
  mastery: Mastery;
  nextReview: Date | null;
  senseCount: number;
}

export type SortKey = "created_desc" | "created_asc" | "alpha" | "next_review";

export interface ListQuery {
  text: string;
  pos: string;
  category: string;
  mastery: string;
  sort: SortKey;
}

export const EMPTY_QUERY: ListQuery = { text: "", pos: "", category: "", mastery: "", sort: "created_desc" };

/** 英単語の部分一致、または日本語訳からの逆引き */
export function matchesText(row: WordRow, text: string): boolean {
  const t = text.normalize("NFKC").trim().toLowerCase();
  if (!t) return true;
  return row.normalized.includes(t) || row.allMeanings.normalize("NFKC").toLowerCase().includes(t);
}

export function filterRows(rows: WordRow[], q: ListQuery): WordRow[] {
  const t = q.text.normalize("NFKC").trim().toLowerCase();
  const res = rows.filter(
    (r) => matchesText(r, t) && (!q.pos || r.pos.includes(q.pos)) && (!q.category || r.categories.includes(q.category)) && (!q.mastery || r.mastery === q.mastery),
  );
  const cmp: Record<SortKey, (a: WordRow, b: WordRow) => number> = {
    created_desc: (a, b) => b.createdAt.localeCompare(a.createdAt),
    created_asc: (a, b) => a.createdAt.localeCompare(b.createdAt),
    alpha: (a, b) => a.normalized.localeCompare(b.normalized),
    next_review: (a, b) => (a.nextReview?.getTime() ?? Infinity) - (b.nextReview?.getTime() ?? Infinity) || a.normalized.localeCompare(b.normalized),
  };
  res.sort(cmp[q.sort]);
  // 検索語と完全一致する英単語は先頭へ
  if (t) {
    const i = res.findIndex((r) => r.normalized === t);
    if (i > 0) res.unshift(...res.splice(i, 1));
  }
  return res;
}
