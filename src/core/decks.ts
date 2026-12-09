// 単語帳（デッキ）。単語ごとに番号（1始まり）を持ち、復習はいま選んでいる単語帳のカードだけを出す。
// 無料で使えるのは単語帳 1 だけで、2 以降は Pro。数に上限は無い（＋で増やせる）。

export const FREE_DECKS = 1;
export const DEFAULT_DECK_NAMES = ["1", "2", "3"];

/** 単語の単語帳番号。未設定や不正な値は 1 */
export function deckOf(d: { deck?: unknown }): number {
  const n = Number(d.deck);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export function deckName(names: string[], n: number): string {
  return names[n - 1]?.trim() || String(n);
}

export function deckUsable(n: number, pro: boolean): boolean {
  return Number.isInteger(n) && n >= 1 && (n <= FREE_DECKS || pro);
}

/** 選択中の単語帳。使えない番号（Pro でない・範囲外）なら 1 に戻す */
export function effectiveDeck(active: number, count: number, pro: boolean): number {
  return deckUsable(active, pro) && active <= Math.max(1, count) ? active : 1;
}

/**
 * 単語帳 removed を削除した後の番号。removed の単語は moveTo へ移し、後ろの単語帳は 1 つずつ詰める。
 * 単語帳 1 は削除しない前提（removed >= 2）。
 */
export function deckAfterRemoval(n: number, removed: number, moveTo: number): number {
  const target = n === removed ? moveTo : n;
  return target > removed ? target - 1 : target;
}

/** 単語帳 1 以外で、残りが 1 つより多ければ削除できる */
export function deckRemovable(n: number, count: number): boolean {
  return Number.isInteger(n) && n >= 2 && n <= count && count > 1;
}

/**
 * 隣の使える単語帳（←→ キー用）。dir は 1（次）か -1（前）。端では反対側に回る。
 * 使える単語帳が他に無ければ null（Pro でないときなど）。
 */
export function adjacentDeck(active: number, count: number, pro: boolean, dir: 1 | -1): number | null {
  const total = Math.max(1, count);
  for (let i = 1; i < total; i++) {
    const n = ((active - 1 + dir * i + total * i) % total) + 1;
    if (deckUsable(n, pro)) return n;
  }
  return null;
}
