import { describe, expect, it } from "vitest";
import { fileNameForWord, isValidWordInput, normalizeWord } from "../src/core/normalize";
import { applySummary, buildNewNote, extractData, newWordData, replaceData, VocabParseError } from "../src/core/noteFormat";
import { diffRefetch, editSense, findDuplicateSenses, jaTokens, representativeByPos } from "../src/core/senses";
import { findRelated, lemmaCandidates } from "../src/core/inflect";
import { applyEdits, emptyEdits } from "../src/core/edits";
import { filterRows, WordRow, EMPTY_QUERY } from "../src/core/listQuery";
import { SenseCandidate } from "../src/core/types";
import { MASTERY_LABEL, formatInterval, masteryLabel } from "../src/core/srs";
import { posLabel, posShort } from "../src/core/senses";
import { setLanguage } from "../src/i18n";

const cand = (pos: string, meaning_ja: string, definition_en?: string, source: SenseCandidate["source"] = "api"): SenseCandidate => ({ pos, meaning_ja, definition_en, source });

describe("normalizeWord（テスト3: 大文字小文字の違いを同一視）", () => {
  it("Conduct / conduct / CONDUCT / 全角 / 前後空白を同じ語にする", () => {
    for (const w of ["Conduct", "conduct", "CONDUCT", "  conduct ", "ｃｏｎｄｕｃｔ"]) expect(normalizeWord(w)).toBe("conduct");
  });
  it("ハイフン・アポストロフィは残し、別語を統合しない", () => {
    expect(normalizeWord("re-cover")).not.toBe(normalizeWord("recover"));
    expect(normalizeWord("don’t")).toBe("don't");
    expect(normalizeWord("Take  Off")).toBe("take off");
  });
  it("入力検証とファイル名", () => {
    expect(isValidWordInput("look up")).toBe(true);
    expect(isValidWordInput("set ~ apart")).toBe(true);
    expect(isValidWordInput("Would you mind doing?")).toBe(true);
    expect(isValidWordInput("123")).toBe(false);
    expect(isValidWordInput("")).toBe(false);
    expect(fileNameForWord("what?")).toBe("what");
  });
});

describe("noteFormat", () => {
  const data = newWordData({
    word: "Conduct",
    senses: [cand("verb", "実施する，行う", "To carry out"), cand("noun", "行動，振る舞い", "Behaviour", "manual")],
    context: { sentence: "They conducted an experiment.", translation: "彼らは実験を行った。" },
    categories: ["TOEIC"],
  });

  it("新規ノートを作って読み戻すと同じデータになる", () => {
    const note = buildNewNote(data);
    expect(note.startsWith("---\n")).toBe(true);
    const ex = extractData(note)!;
    expect(ex.data).toEqual(data);
    expect(ex.data.normalized_word).toBe("conduct");
    expect(ex.data.senses[0].card_id).toMatch(/^c-/);
    expect(ex.data.contexts).toHaveLength(1);
  });

  it("ブロック置換はブロック外の本文を変えない", () => {
    const note = buildNewNote(data) + "自分のメモ\n```js\nconsole.log(1)\n```\n";
    const next = { ...data, note: "更新" };
    const out = replaceData(note, next);
    expect(out.endsWith("自分のメモ\n```js\nconsole.log(1)\n```\n")).toBe(true);
    expect(extractData(out)!.data.note).toBe("更新");
  });

  it("データ中に ``` を含んでもフェンスを壊さない", () => {
    const d = { ...data, note: "```\n危険な文字列\n```" };
    const out = replaceData(buildNewNote(data), d);
    expect(extractData(out)!.data.note).toBe("```\n危険な文字列\n```");
  });

  it("壊れたJSONは例外（上書きしない判断に使う）", () => {
    expect(() => extractData("```vocab\n{broken\n```")).toThrow(VocabParseError);
    expect(extractData("ただのノート")).toBeNull();
  });

  it("欠損項目を補完する", () => {
    const ex = extractData('```vocab\n{"word":"Run","senses":[{"meaning_ja":"走る"}]}\n```')!;
    expect(ex.data.normalized_word).toBe("run");
    expect(ex.data.senses[0].source).toBe("manual");
    expect(ex.data.senses[0].id).toMatch(/^s-/);
  });

  it("applySummary はユーザーのフロントマターを残す", () => {
    const fm: Record<string, unknown> = { tags: ["英語"], mykey: 1 };
    applySummary(fm, data);
    expect(fm.mykey).toBe(1);
    expect(fm.tags).toEqual(["英語", "vocab"]);
    expect(fm.pos).toEqual(["verb", "noun"]);
    expect(fm.meanings).toEqual(["実施する，行う", "行動，振る舞い"]);
  });
});

describe("語義の重複判定（テスト5）", () => {
  const existing = newWordData({ word: "conduct", senses: [cand("verb", "実施する，行う", "To carry out (something organized)")] }).senses;

  it("同じ品詞・同じ訳は same", () => {
    const d = findDuplicateSenses(existing, cand("verb", "実施する、行う"));
    expect(d[0].level).toBe("same");
  });
  it("訳が一部重なれば similar", () => {
    expect(findDuplicateSenses(existing, cand("verb", "実施する"))[0].level).toBe("similar");
  });
  it("品詞が違えば重複扱いしない（テスト4: 異なる意味は追加できる）", () => {
    expect(findDuplicateSenses(existing, cand("noun", "行動，振る舞い"))).toEqual([]);
    expect(findDuplicateSenses(existing, cand("verb", "指揮する"))).toEqual([]);
  });
  it("英語定義が同じなら same", () => {
    expect(findDuplicateSenses(existing, cand("verb", "運営する", "To carry out (something organized).")).map((x) => x.level)).toEqual(["same"]);
  });
  it("括弧内も分割", () => {
    expect([...jaTokens("行動（振る舞い）")]).toEqual(["行動", "振る舞い"]);
  });
});

describe("再取得（テスト6: 手動語義は保持）", () => {
  it("既存語義を変えず、新しい候補だけを返す", () => {
    const d = newWordData({
      word: "conduct",
      senses: [cand("verb", "実施する", "To carry out (something organized)"), cand("verb", "研究を実施する（自分用）", undefined, "manual")],
    });
    const before = structuredClone(d);
    const diff = diffRefetch(d, [cand("verb", "", "To carry out (something organized)"), cand("verb", "", "To lead; to direct")]);
    expect(diff.added.map((c) => c.definition_en)).toEqual(["To lead; to direct"]);
    expect(diff.unchanged).toBe(1);
    expect(diff.protectedCount).toBe(1);
    expect(d).toEqual(before);
  });
});

describe("編集（テスト11: IDを維持）", () => {
  it("API語義を編集すると edited が立ち、id/card_id は変わらない", () => {
    const d = newWordData({ word: "conduct", senses: [cand("verb", "実施する", "x")] });
    const s = d.senses[0];
    const e = editSense(s, { meaning_ja: "実施する，行う" }, "2026-11-01T00:00:00.000Z");
    expect(e.id).toBe(s.id);
    expect(e.card_id).toBe(s.card_id);
    expect(e.edited).toBe(true);
    expect(editSense(s, { meaning_ja: "実施する" }, "t")).toBe(s);
  });

  it("applyEdits は他の語義（別端末で追加された分）を残す", () => {
    const d = newWordData({ word: "conduct", senses: [cand("verb", "実施する"), cand("noun", "行動")] });
    const edits = emptyEdits();
    edits.sensePatches.set(d.senses[0].id, { meaning_ja: "行う" });
    edits.newSenses.push(cand("verb", "指揮する", undefined, "manual"));
    // 編集中に別の語義が追加された最新データ
    const latest = structuredClone(d);
    latest.senses.push({ ...d.senses[1], id: "s-other", card_id: "c-other", meaning_ja: "管理" });
    const out = applyEdits(latest, edits, "2026-11-01T00:00:00.000Z");
    expect(out.senses.map((s) => s.meaning_ja)).toEqual(["行う", "行動", "管理", "指揮する"]);
    expect(out.senses[0].card_id).toBe(d.senses[0].card_id);
  });

  it("削除は指定IDのみ", () => {
    const d = newWordData({ word: "a", senses: [cand("noun", "x"), cand("noun", "y")] });
    const e = emptyEdits();
    e.deletedSenses.add(d.senses[0].id);
    expect(applyEdits(d, e, "t").senses.map((s) => s.meaning_ja)).toEqual(["y"]);
  });
});

describe("代表語義", () => {
  it("品詞ごとに3件＋残り", () => {
    const g = representativeByPos([1, 2, 3, 4, 5].map((i) => ({ pos: "verb", i })).concat([{ pos: "noun", i: 6 }]), 3);
    expect(g.map((x) => [x.pos, x.senses.length, x.rest.length])).toEqual([
      ["verb", 3, 2],
      ["noun", 1, 0],
    ]);
  });
});

describe("関連候補（複数形・過去形・派生語）", () => {
  it("原形候補", () => {
    expect(lemmaCandidates("conducted")).toContain("conduct");
    expect(lemmaCandidates("studies")).toContain("study");
    expect(lemmaCandidates("running")).toContain("run");
    expect(lemmaCandidates("achieving")).toContain("achieve");
  });
  it("登録済みの関連語を見つけ、完全一致は含めない", () => {
    const reg = new Map<string, string[]>([
      ["conduct", []],
      ["conductor", []],
      ["go", ["went", "gone"]],
    ]);
    expect(findRelated("conducted", reg).map((r) => r.word)).toEqual(expect.arrayContaining(["conduct"]));
    expect(findRelated("went", reg).map((r) => r.word)).toEqual(["go"]);
    expect(findRelated("conduct", reg).map((r) => r.word)).not.toContain("conduct");
  });
});

describe("一覧の検索・絞り込み（テスト10）", () => {
  const row = (word: string, meaning: string, pos: string[], created: string, extra: Partial<WordRow> = {}): WordRow => ({
    path: word,
    word,
    normalized: word,
    pos,
    meaning,
    allMeanings: meaning,
    categories: [],
    createdAt: created,
    mastery: "new",
    nextReview: null,
    senseCount: 1,
    ...extra,
  });
  const rows = [
    row("conduct", "実施する", ["verb", "noun"], "2026-10-01", { categories: ["TOEIC"], nextReview: new Date("2026-11-05") }),
    row("achieve", "達成する", ["verb"], "2026-10-03", { mastery: "review", nextReview: new Date("2026-11-02") }),
    row("apple", "りんご", ["noun"], "2026-10-02"),
  ];
  it("全件・並び替え", () => {
    expect(filterRows(rows, EMPTY_QUERY).map((r) => r.word)).toEqual(["achieve", "apple", "conduct"]);
    expect(filterRows(rows, { ...EMPTY_QUERY, sort: "alpha" }).map((r) => r.word)).toEqual(["achieve", "apple", "conduct"]);
    expect(filterRows(rows, { ...EMPTY_QUERY, sort: "created_asc" }).map((r) => r.word)).toEqual(["conduct", "apple", "achieve"]);
    expect(filterRows(rows, { ...EMPTY_QUERY, sort: "next_review" }).map((r) => r.word)).toEqual(["achieve", "conduct", "apple"]);
  });
  it("日本語からの逆引き・品詞・カテゴリ・習得状況", () => {
    expect(filterRows(rows, { ...EMPTY_QUERY, text: "達成" }).map((r) => r.word)).toEqual(["achieve"]);
    expect(filterRows(rows, { ...EMPTY_QUERY, text: "CON" }).map((r) => r.word)).toEqual(["conduct"]);
    expect(filterRows(rows, { ...EMPTY_QUERY, pos: "noun" }).map((r) => r.word).sort()).toEqual(["apple", "conduct"]);
    expect(filterRows(rows, { ...EMPTY_QUERY, category: "TOEIC" }).map((r) => r.word)).toEqual(["conduct"]);
    expect(filterRows(rows, { ...EMPTY_QUERY, mastery: "review" }).map((r) => r.word)).toEqual(["achieve"]);
  });
});

describe("表示文字列の翻訳（core）", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  const later = (min: number) => new Date(now.getTime() + min * 60000);
  it("間隔表示: 英語（既定）と日本語", () => {
    expect([10, 180, 3 * 1440, 60 * 1440, 548 * 1440].map((m) => formatInterval(later(m), now))).toEqual(["10m", "3h", "3d", "2mo", "1.5y"]);
    setLanguage("ja");
    try {
      expect([10, 180, 3 * 1440, 60 * 1440, 548 * 1440].map((m) => formatInterval(later(m), now))).toEqual(["10分", "3時間", "3日", "2か月", "1.5年"]);
    } finally {
      setLanguage("en");
    }
  });
  it("品詞と習得度の表示名", () => {
    expect(posLabel("noun")).toBe("noun");
    expect(posShort("Verb")).toBe("verb");
    expect(posLabel("xyz")).toBe("xyz");
    expect(masteryLabel("mastered")).toBe("Mastered");
    expect(Object.keys(MASTERY_LABEL)).toEqual(["new", "learning", "review", "mastered"]);
    setLanguage("ja");
    try {
      expect(posLabel("noun")).toBe("名詞（noun）");
      expect(posShort("noun")).toBe("名詞");
      expect(MASTERY_LABEL.new).toBe("未学習");
      expect(findDuplicateSenses(newWordData({ word: "x", senses: [cand("verb", "実施する")] }).senses, cand("verb", "実施する"))[0].reason).toBe("同じ品詞・同じ訳");
    } finally {
      setLanguage("en");
    }
  });
});
