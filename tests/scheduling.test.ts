import { describe, expect, it } from "vitest";
import { State } from "ts-fsrs";
import { ReviewLogEntry, buildQueue, makeScheduler, previewIntervals, replay, retrievability } from "../src/core/srs";

const log = (id: string, card: string, rating: 1 | 2 | 3 | 4, at: string): ReviewLogEntry => ({ id, card, word: card, sense: "s", rating, at, dev: "A" });
const ref = (c: string) => ({ cardId: c, word: c, senseId: c, path: c });

describe("出題タイミングの最適化", () => {
  const sch = makeScheduler();

  it("新規で Again のとき、1分後ではなく10分後にもう一度出す（学習ステップは1つ）", () => {
    const at = "2026-10-01T09:00:00Z";
    const st = replay([log("1", "c1", 1, at)], sch).get("c1")!;
    expect(st.card.state).toBe(State.Learning);
    expect(st.card.due.getTime() - Date.parse(at)).toBe(10 * 60 * 1000);
  });

  it("同じ日に同じ評価をした多数のカードでも、次の復習日が1日に集中しない（fuzz）", () => {
    // 3回 Good で数日〜数週間先になる。fuzz が無いと全カードが同じ日になる
    const logs: ReviewLogEntry[] = [];
    const cards = Array.from({ length: 30 }, (_, i) => `card-${i}`);
    for (const c of cards) {
      logs.push(log(`${c}-1`, c, 3, "2026-10-01T09:00:00Z"), log(`${c}-2`, c, 3, "2026-10-01T09:10:00Z"));
    }
    const first = replay(logs, sch);
    for (const c of cards) logs.push(log(`${c}-3`, c, 3, first.get(c)!.card.due.toISOString()));
    const days = new Set(cards.map((c) => replay(logs, sch).get(c)!.card.due.toISOString().slice(0, 10)));
    expect(days.size).toBeGreaterThan(1);
  });

  it("fuzz があっても、同じログからは毎回同じ状態になる（端末間で一致）", () => {
    const logs = [log("1", "c1", 3, "2026-10-01T09:00:00Z"), log("2", "c1", 3, "2026-10-01T09:10:00Z"), log("3", "c1", 3, "2026-10-05T09:00:00Z")];
    expect(replay(logs, makeScheduler()).get("c1")).toEqual(replay(logs, makeScheduler()).get("c1"));
  });

  it("ボタンに出す予定日と、実際に評価したときの予定日が一致する", () => {
    const base = [log("1", "c1", 3, "2026-10-01T09:00:00Z"), log("2", "c1", 3, "2026-10-01T09:10:00Z")];
    const st = replay(base, sch).get("c1")!;
    const now = new Date(st.card.due.getTime() + 3 * 86400000);
    const preview = previewIntervals(st, sch, now, "c1");
    const actual = replay([...base, log("3", "c1", 3, now.toISOString())], sch).get("c1")!;
    expect(actual.card.due.getTime()).toBe(preview[3].getTime());
  });

  it("1日の上限: 溜まった復習は思い出せる確率が高い順に上限まで、残りは翌日以降。新規は出さない", () => {
    const logs: ReviewLogEntry[] = [];
    const ids = ["a", "b", "c", "d", "e"];
    // 期限切れの度合いを変える（古いほど確率が低い）
    ids.forEach((c, i) => logs.push(log(`${c}1`, c, 3, `2026-09-${String(10 + i * 3).padStart(2, "0")}T09:00:00Z`), log(`${c}2`, c, 3, `2026-09-${String(10 + i * 3).padStart(2, "0")}T09:10:00Z`)));
    const states = replay(logs, sch);
    const now = new Date("2026-10-20T12:00:00");
    const r = (st: Parameters<typeof retrievability>[0]) => retrievability(st, sch, now) ?? 0;
    const q = buildQueue([...ids, "n1", "n2"].map(ref), states, now, 10, logs, undefined, { reviewLimit: 3, retrievability: r });
    expect(q.due).toHaveLength(3);
    expect(q.deferred).toBe(2);
    expect(q.fresh).toHaveLength(0);
    const rs = q.due.map((c) => r(states.get(c.cardId)!));
    expect([...rs].sort((x, y) => y - x)).toEqual(rs);
    // 選ばれたのは確率の高い（最近覚えた）方
    expect(q.due.map((c) => c.cardId).sort()).toEqual(["c", "d", "e"]);
  });

  it("上限に余裕があれば新規も出す（上限の残りまで）", () => {
    const q = buildQueue(["n1", "n2", "n3"].map(ref), new Map(), new Date("2026-10-20T12:00:00"), 10, [], undefined, { reviewLimit: 2 });
    expect(q.fresh).toHaveLength(2);
    expect(q.deferred).toBe(0);
  });
});
