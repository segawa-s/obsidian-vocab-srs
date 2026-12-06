import { describe, expect, it } from "vitest";
import { State } from "ts-fsrs";
import { ReviewLogEntry, buildQueue, makeScheduler, masteryOf, parseLogLines, previewIntervals, replay, serializeLog, wordMastery } from "../src/core/srs";
import { Wordlist, mergeSuggestions, fetchRemoteSuggestions } from "../src/core/suggest";
import { WORDLIST } from "../src/data/wordlist.generated";
import { mockHttp } from "./helpers";

const log = (id: string, card: string, rating: 1 | 2 | 3 | 4, at: string, dev = "A"): ReviewLogEntry => ({ id, card, word: "w", sense: "s", rating, at, dev });

describe("FSRS（ts-fsrs）による復習状態", () => {
  const sch = makeScheduler();

  it("Good を続けると間隔が伸び、Again で忘却回数が増える", () => {
    const logs = [log("1", "c1", 3, "2026-10-01T09:00:00Z"), log("2", "c1", 3, "2026-10-01T09:10:00Z")];
    const s1 = replay(logs, sch).get("c1")!;
    expect(s1.reviews).toBe(2);
    expect(s1.card.state).toBe(State.Review);
    const due1 = s1.card.due.getTime();
    const later = [...logs, log("3", "c1", 3, s1.card.due.toISOString())];
    const s2 = replay(later, sch).get("c1")!;
    expect(s2.card.due.getTime() - Date.parse(s1.card.due.toISOString())).toBeGreaterThan(due1 - Date.parse("2026-10-01T09:10:00Z"));
    const s3 = replay([...later, log("4", "c1", 1, s2.card.due.toISOString())], sch).get("c1")!;
    expect(s3.lapses).toBe(1);
    expect(s3.card.state).toBe(State.Relearning);
  });

  it("2端末のログはファイルの順序に関係なく同じ状態になる（同期・競合対策）", () => {
    const a = [log("a1", "c1", 3, "2026-10-01T09:00:00Z", "A"), log("a2", "c1", 3, "2026-10-03T09:00:00Z", "A")];
    const b = [log("b1", "c1", 2, "2026-10-02T09:00:00Z", "B")];
    const s1 = replay([...a, ...b], sch).get("c1")!;
    const s2 = replay([...b, ...a, a[0]], sch).get("c1")!; // 重複行も無視
    expect(s2).toEqual(s1);
    expect(s1.reviews).toBe(3);
  });

  it("ログのシリアライズと壊れた行の無視（再起動後も状態を復元）", () => {
    const text = serializeLog(log("1", "c1", 3, "2026-10-01T09:00:00Z")) + "{壊れた行\n" + serializeLog(log("2", "c1", 5 as 1, "2026-10-01T09:00:00Z"));
    const parsed = parseLogLines(text);
    expect(parsed.map((p) => p.id)).toEqual(["1"]);
    expect(replay(parsed, sch).get("c1")!.reviews).toBe(1);
  });

  it("4段階のプレビューは Again < Hard < Good < Easy", () => {
    const now = new Date("2026-10-01T00:00:00Z");
    const p = previewIntervals(undefined, sch, now);
    expect(p[1].getTime()).toBeLessThan(p[2].getTime());
    expect(p[2].getTime()).toBeLessThan(p[3].getTime());
    expect(p[3].getTime()).toBeLessThan(p[4].getTime());
  });

  it("今日のキュー: 期限切れ＋新規上限", () => {
    const now = new Date("2026-10-10T12:00:00");
    const cards = ["c1", "c2", "c3", "c4"].map((c) => ({ cardId: c, word: c, senseId: c, path: c }));
    const logs = [log("1", "c1", 3, "2026-10-01T09:00:00Z"), log("2", "c1", 3, "2026-10-01T09:10:00Z")];
    const q = buildQueue(cards, replay(logs, sch), now, 2, logs);
    expect(q.due.map((c) => c.cardId)).toEqual(["c1"]);
    expect(q.fresh).toHaveLength(2);
    expect(q.fresh.every((c) => ["c2", "c3", "c4"].includes(c.cardId))).toBe(true);
  });

  it("習得状況", () => {
    expect(masteryOf(undefined)).toBe("new");
    expect(wordMastery(["mastered", "review"])).toBe("review");
    expect(wordMastery([])).toBe("new");
  });
});

describe("入力補完（テスト7・8）", () => {
  const wl = new Wordlist(WORDLIST);

  it("同梱語彙リストで前方一致（オフライン）", () => {
    expect(wl.size).toBeGreaterThan(30000);
    const hits = wl.prefix("condu", 10);
    expect(hits).toContain("conduct");
    expect(hits.every((w) => w.startsWith("condu"))).toBe(true);
    expect(wl.prefix("zzzzq", 5)).toEqual([]);
  });

  it("登録済みを先頭に、登録済み/未登録を区別", () => {
    const s = mergeSuggestions("Condu", ["conductor", "conduct", "apple"], ["conduct", "conduit", "conductive"], ["conducive", "candid"], 8);
    expect(s.slice(0, 2)).toEqual([
      { word: "conduct", registered: true, source: "registered" },
      { word: "conductor", registered: true, source: "registered" },
    ]);
    expect(s.find((x) => x.word === "conduit")).toEqual({ word: "conduit", registered: false, source: "wordlist" });
    expect(s.map((x) => x.word)).toEqual(["conduct", "conductor", "conduit", "conductive", "conducive", "candid"]);
  });

  it("上限件数", () => {
    expect(mergeSuggestions("co", [], wl.prefix("co", 20), [], 5)).toHaveLength(5);
  });

  it("Datamuse: 送るのは入力文字列のみ、失敗時は空", async () => {
    const http = mockHttp([["datamuse", () => ({ status: 200, text: '[{"word":"conduct"},{"word":"conduit"},{"word":"<bad>"}]' })]]);
    expect(await fetchRemoteSuggestions(http, "condu", 10)).toEqual(["conduct", "conduit"]);
    expect(http.calls[0].url).toBe("https://api.datamuse.com/sug?s=condu&max=10");
    expect(await fetchRemoteSuggestions(mockHttp([["datamuse", () => ({ status: 500, text: "" })]]), "x", 5)).toEqual([]);
    // キーが必要になったら（401/403）例外で知らせる
    await expect(fetchRemoteSuggestions(mockHttp([["datamuse", () => ({ status: 401, text: "" })]]), "x", 5)).rejects.toMatchObject({ kind: "no_key" });
  });
});
