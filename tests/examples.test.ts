import { describe, expect, it } from "vitest";
import { findRanges, generateExamples, locateWord, parseExampleLines, parseExampleResponse, pickExample, splitByRanges } from "../src/core/examples";
import { newWordData, senseFromCandidate } from "../src/core/noteFormat";
import { geminiReply, mockHttp } from "./helpers";

describe("例文の中の対象語を探す", () => {
  it("大文字小文字を無視し、単語の途中には一致しない", () => {
    expect(findRanges("Coffee can stimulate the brain.", ["stimulate"])).toEqual([[11, 20]]);
    expect(findRanges("The stimulated cells grew.", ["stimulate"])).toBeNull();
    expect(findRanges("Ask, then ask again.", ["ask"])).toEqual([[0, 3]]);
  });
  it("句が離れていても順に探す", () => {
    expect(findRanges("They carried the plan out quickly.", ["carried", "out"])).toEqual([[5, 12], [22, 25]]);
  });
  it("活用形・句の穴（~）に対応する", () => {
    expect(locateWord("New taxes stimulated growth.", "stimulate")).toEqual([[10, 20]]);
    expect(locateWord("We carried out the survey.", "carry out ~")).not.toBeNull();
    expect(locateWord("Prices are subject to change.", "be subject to")).not.toBeNull();
    expect(locateWord("Nothing here.", "stimulate")).toBeNull();
  });
  it("色付け用に文を分割する", () => {
    expect(splitByRanges("a bc d", [[2, 4]])).toEqual([["a ", false], ["bc", true], [" d", false]]);
  });
});

describe("Gemini の例文応答", () => {
  it("hl が文中に無い例文は捨てる", () => {
    const text = JSON.stringify([
      { index: 0, en: "Music can stimulate memory.", ja: "音楽は記憶を刺激する。", hl: ["stimulate"] },
      { index: 1, en: "This sentence lacks it.", ja: "", hl: ["abrupt"] },
      { index: 9, en: "Out of range stimulate.", ja: "", hl: ["stimulate"] },
    ]);
    const r = parseExampleResponse(text, 2);
    expect(r.map((x) => x.index)).toEqual([0]);
  });
  it("10件を1回の呼び出しで作る", async () => {
    const http = mockHttp([["generativelanguage", () => ({ status: 200, text: geminiReply(JSON.stringify([{ index: 0, en: "Lower rates stimulate spending.", ja: "低金利は消費を促す。", hl: ["stimulate"] }])) })]]);
    const r = await generateExamples(http, { name: "Gemini", format: "gemini", baseUrl: "", model: "m", apiKey: "k" }, [{ word: "stimulate", pos: "verb", meaning_ja: "刺激する" }]);
    expect(http.calls.length).toBe(1);
    expect(r[0].en).toContain("stimulate");
  });
  it("429 は rate_limit エラーになる", async () => {
    const http = mockHttp([["generativelanguage", () => ({ status: 429, text: "" })]]);
    await expect(generateExamples(http, { name: "Gemini", format: "gemini", baseUrl: "", model: "m", apiKey: "k" }, [{ word: "x", pos: "noun", meaning_ja: "x" }])).rejects.toMatchObject({ kind: "rate_limit" });
  });
  it("保存ファイルの壊れた行は飛ばす", () => {
    expect(parseExampleLines('{"sense":"s1","en":"a","hl":["a"],"word":"a","at":"1","dev":"d"}\n{broken\n').length).toBe(1);
  });
});

describe("出題に使う例文の選択", () => {
  const data = newWordData({ word: "stimulate", categories: [], senses: [{ pos: "verb", meaning_ja: "刺激する", source: "manual" }] });
  const sense = data.senses[0];
  it("作成済みの例文を最優先", () => {
    const ex = pickExample(data, sense, { sense: sense.id, word: "stimulate", en: "Coffee stimulates me.", hl: ["stimulates"], at: "1", dev: "d" });
    expect(ex?.source).toBe("generated");
    expect(ex?.ranges).toEqual([[7, 17]]);
  });
  it("語を含まない辞書例文は使わない", () => {
    const s2 = { ...senseFromCandidate({ pos: "verb", meaning_ja: "刺激する", source: "api", example_en: "It wakes you up." }) };
    expect(pickExample({ ...data, senses: [s2] }, s2)).toBeNull();
  });
});
