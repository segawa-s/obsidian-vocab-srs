// 単語ノートをグラフビュー（と検索）に出さないため、Obsidian の「除外するファイル」に単語フォルダを足す。
// 足したのが自分（このプラグイン）のときだけ記録し、外すときもその分だけ外す（ユーザーが自分で入れた設定は触らない）。

export interface IgnoreFilterResult {
  filters: string[];
  /** このプラグインが足したフィルター（無ければ ""） */
  added: string;
  changed: boolean;
}

export function wordsIgnoreFilter(folder: string): string {
  return `${folder.replace(/\/+$/, "")}/Words/`;
}

export function syncIgnoreFilters(current: string[], desired: string | null, prevAdded: string): IgnoreFilterResult {
  let filters = [...current];
  let added = prevAdded;
  if (added && added !== desired) {
    filters = filters.filter((f) => f !== added);
    added = "";
  }
  if (desired && !filters.includes(desired)) {
    filters.push(desired);
    added = desired;
  }
  const changed = filters.length !== current.length || filters.some((f, i) => f !== current[i]);
  return { filters, added, changed };
}
