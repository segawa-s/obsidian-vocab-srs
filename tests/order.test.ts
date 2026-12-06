import { describe, expect, it } from "vitest";
import { interleave, pickBalanced, seededRandom, shuffle, wordDifficulty, Scored } from "../src/core/order";
import { Wordlist } from "../src/core/suggest";
import { WORDLIST, WORDLIST_LEVELS } from "../src/data/wordlist.generated";
import { buildQueue } from "../src/core/srs";

const wl = new Wordlist(WORDLIST, WORDLIST_LEVELS);
const diff = (w: string) => wordDifficulty(w, (x) => wl.levelOf(x), wl.levelCount);
const alphabet = "abcdefghijklmnopqrstuvwxyz";
// a〜z の頭文字ごとに4語ずつ、アルファベット順（取り込み直後のファイル順を再現）
const sample = [
  ...["able", "adopt", "afford", "arrange"],
  ...["back", "belongings", "brochure", "bump"],
  ...["coal", "comprehend", "convey", "critical"],
  ...["deal", "deteriorate", "dimension", "duty"],
  ...["easy", "eligibility", "enlist", "expire"],
  ...["fine", "flaw", "foundation", "funding"],
  ...["go", "grant", "good", "great"],
  ...["meticulous", "mow", "mandatory", "mature"],
].sort();

describe("難易度スコア", () => {
  it("一般的な語は易しく、まれな語・リスト外は難しい", () => {
    expect(diff("good")).toBeLessThan(diff("meticulous"));
    expect(diff("these")).toBeLessThan(diff("upholsterer"));
    expect(diff("qzxvb")).toBe(1);
  });
  it("同じレベルなら頭文字で差がつかない（alternative と substantial など）", () => {
    expect(wl.levelOf("good")).toBe(0);
    expect(Math.abs(diff("alternative") - diff("substantial"))).toBeLessThan(0.15);
  });
  it("熟語は機能語・プレースホルダを除いた最も難しい語で判定", () => {
    expect(diff("in advance")).toBe(diff("advance"));
    expect(diff("set ~ apart")).toBe(Math.max(diff("set"), diff("apart")));
    expect(diff("deprive A of B")).toBe(diff("deprive"));
  });
});

describe("新規カードの選択", () => {
  const items: Scored<string>[] = sample.map((w) => ({ item: w, word: w, score: diff(w) }));

  it("アルファベット順の先頭に偏らない", () => {
    const picked = pickBalanced(items, 10, seededRandom("2026-11-01")).map((s) => s.item);
    const initials = new Set(picked.map((w) => w[0]));
    expect(initials.size).toBeGreaterThanOrEqual(5);
    expect(picked).not.toEqual(sample.slice(0, 10));
  });

  it("易しい語と難しい語が半々", () => {
    const median = [...items].sort((a, b) => a.score - b.score)[Math.ceil(items.length / 2) - 1].score;
    const picked = pickBalanced(items, 10, seededRandom("x"));
    const easy = picked.filter((s) => s.score <= median).length;
    expect(easy).toBe(5);
  });

  it("同じ日は同じ選択、日が変われば変わる", () => {
    const a = pickBalanced(items, 8, seededRandom("2026-11-01")).map((s) => s.item);
    const b = pickBalanced(items, 8, seededRandom("2026-11-01")).map((s) => s.item);
    const c = pickBalanced(items, 8, seededRandom("2026-11-02")).map((s) => s.item);
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });

  it("同じ単語の別語義は、他に候補があれば同じ日に出さない", () => {
    const multi: Scored<string>[] = [
      ...["s1", "s2", "s3"].map((id) => ({ item: id, word: "further", score: 0.2 })),
      ...["coal", "duty", "flaw"].map((w) => ({ item: w, word: w, score: diff(w) })),
    ];
    const picked = pickBalanced(multi, 4, seededRandom("d"));
    expect(picked.filter((s) => s.word === "further")).toHaveLength(1);
  });

  it("buildQueue の既定でもシャッフルされる", () => {
    const cards = sample.map((w) => ({ cardId: w, word: w, senseId: w, path: w }));
    const q = buildQueue(cards, new Map(), new Date("2026-11-01T09:00:00"), 10, []);
    expect(q.fresh).toHaveLength(10);
    expect(q.fresh.map((c) => c.word)).not.toEqual(sample.slice(0, 10));
  });
});

describe("出題順（交互・連続回避）", () => {
  const items: Scored<string>[] = sample.map((w) => ({ item: w, word: w, score: diff(w) }));
  const order = interleave(items, seededRandom("seed"));
  const median = [...items].sort((a, b) => a.score - b.score)[Math.ceil(items.length / 2) - 1].score;

  it("全件を1回ずつ含む", () => {
    expect(order.map((s) => s.item).sort()).toEqual([...sample].sort());
  });
  it("易しい・難しいが交互になる", () => {
    // 易しい組の全語 ≦ 難しい組の全語 なので、交互なら各ペア（易→難）でスコアが下がらない
    for (let i = 0; i + 1 < order.length; i += 2) expect(order[i].score).toBeLessThanOrEqual(order[i + 1].score);
    // 前半と後半に難しい語が偏らない
    const hardIdx = order.map((s, i) => (s.score > median ? i : -1)).filter((i) => i >= 0);
    expect(hardIdx.filter((i) => i < order.length / 2).length).toBeGreaterThanOrEqual(hardIdx.length / 2 - 2);
  });
  it("同じ頭文字が連続しない", () => {
    for (let i = 1; i < order.length; i++) expect(order[i].word[0]).not.toBe(order[i - 1].word[0]);
  });
  it("同じ単語の別語義が連続しない", () => {
    const multi: Scored<string>[] = [
      ...["s1", "s2", "s3"].map((id, i) => ({ item: id, word: "further", score: 0.1 * i })),
      ...["coal", "duty", "flaw", "mow"].map((w) => ({ item: w, word: w, score: diff(w) })),
    ];
    const o = interleave(multi, seededRandom("z"));
    for (let i = 1; i < o.length; i++) expect(o[i].word === "further" && o[i - 1].word === "further").toBe(false);
  });
  it("shuffle は要素を保つ", () => {
    expect(shuffle([...alphabet], seededRandom("a")).sort().join("")).toBe(alphabet);
  });
});
