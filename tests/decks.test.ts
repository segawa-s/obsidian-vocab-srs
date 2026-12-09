import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { DEFAULT_DECK_NAMES, adjacentDeck, deckAfterRemoval, deckName, deckRemovable, deckOf, deckUsable, effectiveDeck } from "../src/core/decks";
import { verifyLicense } from "../src/core/license";
import { buildNewNote, extractData, frontmatterSummary, newWordData, applySummary } from "../src/core/noteFormat";
import { ReviewLogEntry, buildQueue, makeScheduler, replay } from "../src/core/srs";

const ref = (c: string) => ({ cardId: c, word: c, senseId: c, path: c });
const log = (id: string, card: string, at: string): ReviewLogEntry => ({ id, card, word: card, sense: "s", rating: 3, at, dev: "A" });

describe("単語帳", () => {
  it("←→ で隣の使える単語帳へ。端では反対側に回り、使える単語帳が他に無ければ null", () => {
    expect(adjacentDeck(1, 3, true, 1)).toBe(2);
    expect(adjacentDeck(3, 3, true, 1)).toBe(1);
    expect(adjacentDeck(1, 3, true, -1)).toBe(3);
    expect(adjacentDeck(2, 3, true, -1)).toBe(1);
    // Pro でなければ単語帳 1 しか使えない
    expect(adjacentDeck(1, 3, false, 1)).toBeNull();
    expect(adjacentDeck(1, 1, true, 1)).toBeNull();
  });

  it("番号が無い・不正な単語は単語帳 1", () => {
    expect(deckOf({})).toBe(1);
    expect(deckOf({ deck: 0 })).toBe(1);
    expect(deckOf({ deck: "x" })).toBe(1);
    expect(deckOf({ deck: 1.5 })).toBe(1);
    expect(deckOf({ deck: 3 })).toBe(3);
    // 上限は無い
    expect(deckOf({ deck: 25 })).toBe(25);
    expect(deckUsable(25, true)).toBe(true);
  });

  it("初期名は 1, 2, 3。空の名前は番号で表示", () => {
    expect(DEFAULT_DECK_NAMES).toEqual(["1", "2", "3"]);
    expect(deckName(["英検", "  ", "3"], 1)).toBe("英検");
    expect(deckName(["英検", "  ", "3"], 2)).toBe("2");
    expect(deckName(["1"], 5)).toBe("5");
  });

  it("無料は単語帳 1 だけ。Pro なら 2 以降も使える", () => {
    expect(deckUsable(1, false)).toBe(true);
    expect(deckUsable(2, false)).toBe(false);
    expect(deckUsable(2, true)).toBe(true);
    expect(effectiveDeck(2, 3, false)).toBe(1);
    expect(effectiveDeck(2, 3, true)).toBe(2);
    expect(effectiveDeck(4, 3, true)).toBe(1);
  });

  it("登録先の初期値は前回の単語帳。Pro が切れた・単語帳を減らしたときは 1", () => {
    // addDeckDefault は effectiveDeck(lastAddDeck, 単語帳の数, Pro) を返す
    expect(effectiveDeck(3, 3, true)).toBe(3);
    expect(effectiveDeck(3, 3, false)).toBe(1);
    expect(effectiveDeck(3, 2, true)).toBe(1);
  });

  it("単語帳の番号はノートに保存され、フロントマターにも出る（カテゴリは出さない）", () => {
    const d = newWordData({ word: "conduct", deck: 2, senses: [{ pos: "verb", meaning_ja: "行う", source: "manual" }] });
    expect(d.deck).toBe(2);
    expect(extractData(buildNewNote(d))!.data.deck).toBe(2);
    const fm = frontmatterSummary(d);
    expect(fm.deck).toBe(2);
    expect("categories" in fm).toBe(false);
    // 旧版のカテゴリがフロントマターに残っていたら消す
    const old: Record<string, unknown> = { categories: ["TOEIC"], mine: 1 };
    applySummary(old, d);
    expect("categories" in old).toBe(false);
    expect(old.mine).toBe(1);
  });

  it("選んだ単語帳を削除: 中の単語は移し先へ、後ろの単語帳は番号を詰める", () => {
    // 1..5 のうち 3 を削除し、中身を 5 へ移す
    expect([1, 2, 3, 4, 5].map((n) => deckAfterRemoval(n, 3, 5))).toEqual([1, 2, 4, 3, 4]);
    // 中身を 1 へ移す
    expect([1, 2, 3, 4].map((n) => deckAfterRemoval(n, 2, 1))).toEqual([1, 1, 2, 3]);
  });

  it("単語帳 1 と、最後の 1 つは削除できない", () => {
    expect(deckRemovable(1, 3)).toBe(false);
    expect(deckRemovable(2, 3)).toBe(true);
    expect(deckRemovable(3, 3)).toBe(true);
    expect(deckRemovable(4, 3)).toBe(false);
    expect(deckRemovable(2, 1)).toBe(false);
  });

  it("1日の上限は単語帳ごとに数える（別の単語帳の復習で減らない）", () => {
    const sch = makeScheduler();
    const now = new Date("2026-10-20T12:00:00");
    // 単語帳 2 のカード b を今日 2 回復習済み、単語帳 1 は新規 3 枚
    const logs = [log("1", "b1", "2026-10-01T09:00:00"), log("2", "b1", "2026-10-20T09:00:00"), log("3", "b2", "2026-10-01T09:00:00"), log("4", "b2", "2026-10-20T09:00:00")];
    const states = replay(logs, sch);
    const q = buildQueue(["a1", "a2", "a3"].map(ref), states, now, 10, logs, undefined, { reviewLimit: 3 });
    expect(q.fresh).toHaveLength(3);
    expect(q.reviewedToday).toBe(0);
  });
});

describe("Pro ライセンス", () => {
  it("形式違い・改ざんは無効", async () => {
    expect(await verifyLicense("")).toBeNull();
    expect(await verifyLicense("abc")).toBeNull();
    expect(await verifyLicense("VSRS1.e30.AAAA")).toBeNull();
  });

  it("自分で作った鍵で署名したキーは有効、中身を書き換えると無効", async () => {
    const { subtle } = globalThis.crypto;
    const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pub = await subtle.exportKey("jwk", pair.publicKey);
    const b64 = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
    const payload = new TextEncoder().encode(JSON.stringify({ v: 1, plan: "pro", id: "t-1", iat: "2026-12-08" }));
    const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, payload);
    const key = `VSRS1.${b64(payload)}.${b64(sig)}`;
    expect((await verifyLicense(key, pub))?.id).toBe("t-1");
    const forged = `VSRS1.${b64(new TextEncoder().encode(JSON.stringify({ v: 1, plan: "pro", id: "t-2", iat: "2026-12-08" })))}.${b64(sig)}`;
    expect(await verifyLicense(forged, pub)).toBeNull();
    // 同梱の公開鍵とは別の鍵なので無効
    expect(await verifyLicense(key)).toBeNull();
  });

  // 作者の端末にだけある、本物の鍵で発行したテスト用キー（リポジトリには含めない）
  const local = process.env.VOCAB_TEST_LICENSE;
  it.skipIf(!local || !existsSync(local))("作者の秘密鍵で発行したキーが、同梱の公開鍵で有効になる", async () => {
    const key = readFileSync(local!, "utf8").trim();
    expect((await verifyLicense(key))?.plan).toBe("pro");
  });
});
