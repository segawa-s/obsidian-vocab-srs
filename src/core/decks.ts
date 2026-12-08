// 単語帳（デッキ）。単語ごとに番号（1始まり）を持ち、復習はいま選んでいる単語帳のカードだけを出す。
// 無料で使えるのは単語帳 1 だけで、2 以降は Pro。

export const FREE_DECKS = 1;
export const MAX_DECKS = 10;
export const DEFAULT_DECK_NAMES = ["1", "2", "3"];

/** 単語の単語帳番号。未設定や不正な値は 1 */
export function deckOf(d: { deck?: unknown }): number {
  const n = Number(d.deck);
  return Number.isInteger(n) && n >= 1 && n <= MAX_DECKS ? n : 1;
}

export function deckName(names: string[], n: number): string {
  return names[n - 1]?.trim() || String(n);
}

export function deckUsable(n: number, pro: boolean): boolean {
  return n >= 1 && n <= MAX_DECKS && (n <= FREE_DECKS || pro);
}

/** 選択中の単語帳。使えない番号（Pro でない・範囲外）なら 1 に戻す */
export function effectiveDeck(active: number, count: number, pro: boolean): number {
  return deckUsable(active, pro) && active <= Math.max(1, count) ? active : 1;
}
