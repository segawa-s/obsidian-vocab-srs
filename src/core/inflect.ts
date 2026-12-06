import { t } from "../i18n";
// 複数形・過去形・派生語などの「関連候補」を探す。完全一致とは区別して提示するだけで、統合はしない。

/** 語形変化を取り除いた原形候補を返す（簡易ルール。誤りを含み得るので候補扱い） */
export function lemmaCandidates(word: string): string[] {
  const w = word.toLowerCase();
  const out = new Set<string>();
  const add = (s: string) => {
    if (s.length >= 2 && s !== w) out.add(s);
  };
  const undouble = (stem: string) => {
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && !/[aeiou]/.test(stem[stem.length - 1])) add(stem.slice(0, -1));
  };
  if (w.endsWith("ies")) add(w.slice(0, -3) + "y");
  if (w.endsWith("es")) add(w.slice(0, -2));
  if (w.endsWith("s") && !w.endsWith("ss")) add(w.slice(0, -1));
  if (w.endsWith("ied")) add(w.slice(0, -3) + "y");
  if (w.endsWith("ed")) {
    const stem = w.slice(0, -2);
    add(stem);
    add(stem + "e");
    undouble(stem);
  }
  if (w.endsWith("ing")) {
    const stem = w.slice(0, -3);
    add(stem);
    add(stem + "e");
    undouble(stem);
  }
  for (const suf of ["er", "est"]) {
    if (w.endsWith(suf)) {
      const stem = w.slice(0, -suf.length);
      add(stem);
      add(stem + "e");
      if (stem.endsWith("i")) add(stem.slice(0, -1) + "y");
      undouble(stem);
    }
  }
  if (w.endsWith("ly")) {
    add(w.slice(0, -2));
    if (w.endsWith("ily")) add(w.slice(0, -3) + "y");
  }
  for (const suf of ["ion", "ive", "ment", "ness", "ity", "able", "ible", "al", "or"]) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      const stem = w.slice(0, -suf.length);
      add(stem);
      add(stem + "e");
    }
  }
  return [...out];
}

export interface RelatedHit {
  word: string;
  reason: string;
}

/**
 * 入力語と関連しそうな登録済み語を返す。
 * @param registered 正規化済みの登録語 → 語形変化リスト（forms）
 */
export function findRelated(input: string, registered: Map<string, string[]>, limit = 6): RelatedHit[] {
  const w = input.toLowerCase();
  const hits = new Map<string, string>();
  for (const lemma of lemmaCandidates(w)) if (registered.has(lemma)) hits.set(lemma, t("core.related.lemma"));
  for (const [reg, forms] of registered) {
    if (reg === w || hits.has(reg)) continue;
    if (forms.includes(w)) hits.set(reg, t("core.related.inflection"));
    else if (lemmaCandidates(reg).includes(w)) hits.set(reg, t("core.related.derivedForm"));
    else if (w.length >= 4 && reg.length >= 4 && (reg.startsWith(w) || w.startsWith(reg)) && Math.abs(reg.length - w.length) <= 5) hits.set(reg, t("core.related.derivative"));
  }
  return [...hits.entries()].slice(0, limit).map(([word, reason]) => ({ word, reason }));
}
