// 編集画面の変更を最新の単語データに適用する。
// IDで対象を特定するため、編集中に別端末・別画面で追加された語義も失われない。
// 語義の id / card_id は変えない＝復習履歴（card_id で紐づく）は維持される。

import { SenseCandidate, WordContext, WordData } from "./types";
import { editSense } from "./senses";
import { senseFromCandidate } from "./noteFormat";

export type SensePatch = Parameters<typeof editSense>[1];

export interface WordEdits {
  sensePatches: Map<string, SensePatch>;
  deletedSenses: Set<string>;
  newSenses: SenseCandidate[];
  contextPatches: Map<string, Partial<Pick<WordContext, "sentence" | "translation" | "note" | "category">>>;
  deletedContexts: Set<string>;
  categories?: string[];
  note?: string;
  pronunciation?: string;
}

export function emptyEdits(): WordEdits {
  return { sensePatches: new Map(), deletedSenses: new Set(), newSenses: [], contextPatches: new Map(), deletedContexts: new Set() };
}

export function applyEdits(d: WordData, e: WordEdits, at: string): WordData {
  const next: WordData = { ...d };
  next.senses = d.senses
    .filter((s) => !e.deletedSenses.has(s.id))
    .map((s) => {
      const p = e.sensePatches.get(s.id);
      return p ? editSense(s, p, at) : s;
    });
  next.senses.push(...e.newSenses.filter((c) => c.meaning_ja.trim()).map((c) => senseFromCandidate(c, at)));
  next.contexts = d.contexts
    .filter((c) => !e.deletedContexts.has(c.id))
    .map((c) => {
      const p = e.contextPatches.get(c.id);
      if (!p) return c;
      const n: WordContext = { ...c };
      for (const [k, v] of Object.entries(p) as [keyof typeof p, string | undefined][]) {
        const val = (v ?? "").trim();
        if (val) (n as unknown as Record<string, string>)[k] = val;
        else if (k !== "sentence") delete n[k];
      }
      return n;
    })
    .filter((c) => c.sentence.trim());
  if (e.categories) next.categories = [...new Set(e.categories)];
  if (e.note !== undefined) {
    if (e.note.trim()) next.note = e.note.trim();
    else delete next.note;
  }
  if (e.pronunciation !== undefined) {
    if (e.pronunciation.trim()) next.pronunciation = e.pronunciation.trim();
    else delete next.pronunciation;
  }
  return next;
}
