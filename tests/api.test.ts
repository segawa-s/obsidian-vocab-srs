import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { parseDictionaryResponse, fetchDictionary } from "../src/core/dictionary";
import { cleanWikiText, fetchJapanese, parseEnTranslations, parseJaWiktionary } from "../src/core/wiktionary";
import { lookupWord, clearLookupCache, spellingVariants } from "../src/services/lookup";
import { diffRefetch } from "../src/core/senses";
import { newWordData } from "../src/core/noteFormat";
import { conductJson, mockHttp, geminiReply } from "./helpers";
import { parseTranslateResponse, translateCandidates, extractGeminiText } from "../src/core/gemini";
import { AiConfig } from "../src/core/ai";
import { ApiError } from "../src/core/http";

const fx = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");
const wikitext = (name: string) => JSON.parse(fx(name)).parse.wikitext as string;
const GEM: AiConfig = { name: "Gemini", format: "gemini", baseUrl: "", model: "gm", apiKey: "k" };
const opts = { useEnglishFallback: true, ai: null as AiConfig | null, maxTranslate: 15 };
const ok = (text: string) => () => ({ status: 200, text });

describe("Free Dictionary API の解析", () => {
  it("品詞ごとの語義・発音・出典を取り出す", () => {
    const r = parseDictionaryResponse("conduct", JSON.parse(conductJson));
    expect(r.pronunciation).toBe("/ˈkɒndʌkt/");
    expect(r.audio).toMatch(/^https:\/\/.*\.mp3$/);
    expect(r.candidates.filter((c) => c.pos === "noun")).toHaveLength(6);
    expect(r.candidates.filter((c) => c.pos === "verb")).toHaveLength(7);
    const c = r.candidates.find((x) => x.example_en === "He conducted himself well.")!;
    expect(c.source).toBe("api");
    expect(c.source_info?.url).toBe("https://en.wiktionary.org/wiki/conduct");
    expect(c.source_info?.license).toBe("CC BY-SA 3.0");
  });
  it("502 は1回だけ再試行する", async () => {
    let n = 0;
    const http = mockHttp([["dictionaryapi", () => (++n === 1 ? { status: 502, text: "" } : { status: 200, text: conductJson })]]);
    const r = await fetchDictionary(http, "conduct", 0);
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(http.calls).toHaveLength(2);
    await expect(fetchDictionary(mockHttp([["dictionaryapi", () => ({ status: 502, text: "" })]]), "x", 0)).rejects.toMatchObject({ kind: "http" });
  });
  it("404 は not_found、通信例外は offline", async () => {
    await expect(fetchDictionary(mockHttp([["dictionaryapi", () => ({ status: 404, text: "{}" })]]), "qzx")).rejects.toMatchObject({ kind: "not_found" });
    await expect(fetchDictionary(mockHttp([["dictionaryapi", () => new Error("net::ERR_INTERNET_DISCONNECTED")]]), "qzx")).rejects.toMatchObject({ kind: "offline" });
  });
});

describe("Wiktionary 日本語版の解析", () => {
  it("品詞ごとの日本語の語義（実データ: conduct）", () => {
    const c = parseJaWiktionary("conduct", wikitext("ja-conduct.json"));
    expect(c.map((x) => [x.pos, x.meaning_ja])).toEqual([
      ["noun", "運営，管理"],
      ["noun", "案内"],
      ["noun", "行為，ふるまい，品行"],
      ["verb", "運営する，管理する"],
      ["verb", "指揮する"],
      ["verb", "伝導する"],
    ]);
    expect(c[0].source_info).toMatchObject({ provider: "Wiktionary 日本語版", license: "CC BY-SA 4.0" });
  });
  it("おくりがな・ふりがな・context テンプレートを展開（実データ: mitigate）", () => {
    const c = parseJaWiktionary("mitigate", wikitext("ja-mitigate.json"));
    expect(c[0].meaning_ja).toBe("（苦痛などを）和らげる，鎮める");
    expect(c[1].meaning_ja).toBe("（刑罰などを）軽減する");
  });
  it("テンプレート展開の個別ケース", () => {
    expect(cleanWikiText("{{おくりがな3|至|いた|る|所|ところ||いたるところ}}に[[存在]]する。")).toBe("至る所に存在する");
    expect(cleanWikiText("{{ふりがな|梃子|てこ}}の[[作用]]。")).toBe("梃子の作用");
    expect(cleanWikiText("{{context|software|lang=en}}[[実装]]する。")).toBe("実装する");
    expect(cleanWikiText("[[なしとげる|成し遂げる]]、[[達成]]する。")).toBe("成し遂げる，達成する");
    expect(cleanWikiText("'''強調'''<ref>出典</ref><!-- メモ -->")).toBe("強調");
    expect(cleanWikiText("[[影響力]]。[[効力]]。[[勢力]]。")).toBe("影響力，効力，勢力");
  });
  it("英語セクションが無ければ空", () => {
    expect(parseJaWiktionary("x", "=={{L|ja}}==\n==={{noun}}===\n#日本語の語\n")).toEqual([]);
  });
  it("発音見出し {{pron}} の箇条書きは語義にしない", () => {
    const c = parseJaWiktionary("x", "=={{L|en}}==\n==={{pron}}===\n# 発音\n==={{adj}}===\n#速い\n");
    expect(c.map((x) => [x.pos, x.meaning_ja])).toEqual([["adjective", "速い"]]);
  });
});

describe("Wiktionary 英語版の翻訳表（日本語版に無い語の補完）", () => {
  it("Japanese 行を語義（英語の説明つき）として取り出す（実データ: serendipity）", () => {
    const r = parseEnTranslations("serendipity", wikitext("en-serendipity.json"));
    expect(r.candidates[0]).toMatchObject({ pos: "noun", meaning_ja: "偶察力，セレンディピティ" });
    expect(r.candidates[0].definition_en).toMatch(/accident/);
  });
  it("翻訳サブページの参照を検出", () => {
    const r = parseEnTranslations("x", "==English==\n===Noun===\n{{trans-see|something|x/translations}}\n");
    expect(r.needsSubpage).toBe(true);
  });
  it("日本語版に無ければ英語版を使い、あれば英語版は呼ばない", async () => {
    const http = mockHttp([
      ["ja.wiktionary", ok(fx("ja-serendipity.json"))],
      ["en.wiktionary", ok(fx("en-serendipity.json"))],
    ]);
    const r = await fetchJapanese(http, "serendipity");
    expect(r.provider).toBe("Wiktionary 英語版（翻訳表）");
    expect(r.candidates.length).toBeGreaterThan(0);
    const http2 = mockHttp([["ja.wiktionary", ok(fx("ja-conduct.json"))]]);
    await fetchJapanese(http2, "conduct");
    expect(http2.calls.map((c) => new URL(c.url).host)).toEqual(["ja.wiktionary.org"]);
    expect(http2.calls[0].headers?.["Api-User-Agent"]).toMatch(/obsidian-vocab-srs/);
  });
  it("429 は rate_limit", async () => {
    await expect(fetchJapanese(mockHttp([["wiktionary", () => ({ status: 429, text: "" })]]), "x")).rejects.toMatchObject({ kind: "rate_limit" });
  });
});

describe("lookupWord（テスト1・9・エラー処理）— APIキー不要", () => {
  const both = () =>
    mockHttp([
      ["ja.wiktionary", ok(fx("ja-conduct.json"))],
      ["dictionaryapi", ok(conductJson)],
    ]);

  it("日本語訳の候補を先に、英語の定義だけの候補を後に返す（テスト1）", async () => {
    clearLookupCache();
    const r = await lookupWord(both(), "conduct", opts);
    expect(r.japaneseFound && r.dictionaryFound).toBe(true);
    expect(r.candidates.slice(0, 6).every((c) => c.meaning_ja)).toBe(true);
    expect(r.candidates.slice(6).every((c) => !c.meaning_ja && c.definition_en)).toBe(true);
    expect(r.candidates).toHaveLength(6 + 13);
    expect(r.pronunciation).toBe("/ˈkɒndʌkt/");
    expect(r.warnings).toEqual([]);
  });

  it("オフラインでも例外にせず、手動入力へ誘導（テスト9）", async () => {
    clearLookupCache();
    const r = await lookupWord(mockHttp([["", () => new Error("offline")]]), "conduct", opts);
    expect(r.candidates).toEqual([]);
    expect(r.warnings.join()).toMatch(/offline/);
  });

  it("辞書APIが落ちていても日本語訳は返す", async () => {
    clearLookupCache();
    const http = mockHttp([
      ["ja.wiktionary", ok(fx("ja-conduct.json"))],
      ["dictionaryapi", () => ({ status: 502, text: "" })],
    ]);
    const r = await lookupWord(http, "conduct", opts);
    expect(r.candidates).toHaveLength(6);
    expect(r.warnings.join()).toMatch(/502/);
  });

  it("日本語訳が見つからなければ英語の定義のみ＋警告", async () => {
    clearLookupCache();
    const http = mockHttp([
      ["ja.wiktionary", ok(fx("ja-serendipity.json"))],
      ["dictionaryapi", ok(conductJson)],
    ]);
    const r = await lookupWord(http, "conduct", { ...opts, useEnglishFallback: false });
    expect(r.japaneseFound).toBe(false);
    expect(r.candidates.every((c) => !c.meaning_ja)).toBe(true);
    expect(r.warnings.join()).toMatch(/No Japanese translation found/);
  });

  it("失敗を含む結果はキャッシュせず、次回は取り直す", async () => {
    clearLookupCache();
    let fail = true;
    const http = mockHttp([
      ["ja.wiktionary", () => (fail ? { status: 429, text: "" } : { status: 200, text: fx("ja-conduct.json") })],
      ["dictionaryapi", ok(conductJson)],
    ]);
    expect((await lookupWord(http, "conduct", opts)).japaneseFound).toBe(false);
    fail = false;
    expect((await lookupWord(http, "conduct", opts)).japaneseFound).toBe(true);
  });
});

describe("再取得の照合（Wiktionary日本語版の語義は英語定義を持たない）", () => {
  it("品詞＋訳（編集前の訳を含む）で登録済みと判定", async () => {
    clearLookupCache();
    const http = mockHttp([
      ["ja.wiktionary", ok(fx("ja-conduct.json"))],
      ["dictionaryapi", ok(conductJson)],
    ]);
    const r = await lookupWord(http, "conduct", opts);
    const d = newWordData({ word: "conduct", senses: [r.candidates[0], { ...r.candidates[4], meaning_ja: "指揮する（オーケストラ）", orig_meaning_ja: "指揮する" }] });
    expect(d.senses[1].edited).toBe(true);
    const diff = diffRefetch(d, r.candidates);
    expect(diff.unchanged).toBe(2);
    expect(diff.added.map((c) => c.meaning_ja)).not.toContain("運営，管理");
    expect(diff.added.map((c) => c.meaning_ja)).not.toContain("指揮する");
  });
});

describe("Gemini 翻訳（任意）", () => {
  const withGemini = (handler: (req: { body?: string }) => { status: number; text: string }) =>
    mockHttp([
      ["ja.wiktionary", ok(fx("ja-conduct.json"))],
      ["dictionaryapi", ok(conductJson)],
      ["generativelanguage", handler],
    ]);
  const echo = (req: { body?: string }) => {
    const items = JSON.parse(JSON.parse(req.body!).contents[0].parts[0].text.split("\n").pop()!);
    return { status: 200, text: geminiReply(JSON.stringify(items.map((it: { index: number }) => ({ index: it.index, meaning_ja: `訳${it.index}`, example_ja: "例文訳" })))) };
  };

  it("キーがあれば英語の定義を訳す。Wiktionaryの訳が先、AI訳は後", async () => {
    clearLookupCache();
    const http = withGemini(echo);
    const r = await lookupWord(http, "conduct", { ...opts, ai: GEM });
    expect(r.candidates.slice(0, 6).every((c) => !c.source_info?.translated_by)).toBe(true);
    expect(r.candidates.slice(6).every((c) => c.meaning_ja.startsWith("訳") && c.source_info?.translated_by === "gm")).toBe(true);
    expect(r.candidates.find((c) => c.example_en)?.example_ja).toBe("例文訳");
    expect(http.calls.filter((c) => c.url.includes("generativelanguage"))).toHaveLength(1);
  });

  it("キーが無ければ Gemini を呼ばない", async () => {
    clearLookupCache();
    const http = withGemini(echo);
    await lookupWord(http, "conduct", opts);
    expect(http.calls.some((c) => c.url.includes("generativelanguage"))).toBe(false);
  });

  it("無料枠の上限（429）でも Wiktionary の訳と英語の定義は返す", async () => {
    clearLookupCache();
    const r = await lookupWord(withGemini(() => ({ status: 429, text: "{}" })), "conduct", { ...opts, ai: GEM });
    expect(r.candidates).toHaveLength(19);
    expect(r.candidates.slice(0, 6).every((c) => c.meaning_ja)).toBe(true);
    expect(r.warnings.join()).toMatch(/usage limit/);
  });

  it("上限件数だけ訳す", async () => {
    clearLookupCache();
    const r = await lookupWord(withGemini(echo), "conduct", { ...opts, ai: GEM, maxTranslate: 3 });
    expect(r.candidates.filter((c) => c.source_info?.translated_by)).toHaveLength(3);
  });

  it("応答の検証（不正なJSON・範囲外index・重複・拒否）", () => {
    expect(parseTranslateResponse('```json\n{"items":[{"index":0,"meaning_ja":"a"},{"index":0,"meaning_ja":"b"},{"index":5,"meaning_ja":"c"}]}\n```', 2)).toEqual([{ index: 0, meaning_ja: "a" }]);
    expect(() => parseTranslateResponse("意味は実施です", 1)).toThrow(ApiError);
    expect(() => extractGeminiText({ promptFeedback: { blockReason: "SAFETY" } })).toThrow(/SAFETY/);
  });

  it("キーはヘッダーで送り、URL・本文に含めない。メモは送らない", async () => {
    const http = mockHttp([["generativelanguage", () => ({ status: 200, text: geminiReply('[{"index":0,"meaning_ja":"実施する"}]') })]]);
    await translateCandidates(http, { ...GEM, apiKey: "secret-key" }, "conduct", [{ pos: "verb", meaning_ja: "", definition_en: "To carry out", source: "api", user_note: "個人メモ" }]);
    const req = http.calls[0];
    expect(req.headers?.["x-goog-api-key"]).toBe("secret-key");
    expect(req.url + req.body).not.toContain("secret-key");
    expect(req.body).not.toContain("個人メモ");
  });
});
describe("見つからない語（表記ゆれ・AIによる意味推定）", () => {
  const missing = { status: 200, text: JSON.stringify({ error: { code: "missingtitle" } }) };
  const mouthDict = JSON.stringify([{ word: "mouth-watering", meanings: [{ partOfSpeech: "adjective", definitions: [{ definition: "That is pleasing to the sense of taste; appetizing." }] }] }]);

  it("表記ゆれ候補", () => {
    expect(spellingVariants("mouth watering")).toEqual(["mouth-watering", "mouthwatering"]);
    expect(spellingVariants("follow-up")).toEqual(["follow up", "followup"]);
    expect(spellingVariants("conduct")).toEqual([]);
  });

  it("mouth watering → mouth-watering の辞書結果を使い、Geminiで訳す", async () => {
    clearLookupCache();
    const http = mockHttp([
      ["wiktionary", () => missing],
      ["entries/en/mouth-watering", ok(mouthDict)],
      ["dictionaryapi", () => ({ status: 404, text: "{}" })],
      ["generativelanguage", () => ({ status: 200, text: geminiReply('[{"index":0,"meaning_ja":"よだれが出そうな，食欲をそそる"}]') })],
    ]);
    const r = await lookupWord(http, "mouth watering", { ...opts, ai: GEM });
    expect(r.word).toBe("mouth-watering");
    expect(r.variantOf).toBe("mouth watering");
    expect(r.candidates[0]).toMatchObject({ pos: "adjective", meaning_ja: "よだれが出そうな，食欲をそそる" });
    expect(r.warnings[0]).toMatch(/mouth-watering/);
  });

  it("どの表記でも無ければ Gemini に意味だけを推定させる（source=ai・例文なし）", async () => {
    clearLookupCache();
    const http = mockHttp([
      ["wiktionary", () => missing],
      ["dictionaryapi", () => ({ status: 404, text: "{}" })],
      ["generativelanguage", () => ({ status: 200, text: geminiReply('[{"pos":"Adjective","meaning_ja":"とても美味しそうな","definition_en":"very appetizing","example_en":"x"}]') })],
    ]);
    const r = await lookupWord(http, "zzz yummy", { ...opts, ai: GEM });
    expect(r.aiGenerated).toBe(true);
    expect(r.candidates).toEqual([expect.objectContaining({ pos: "adjective", meaning_ja: "とても美味しそうな", source: "ai" })]);
    expect(r.candidates[0].example_en).toBeUndefined();
    const prompt = JSON.parse(http.calls.find((c) => c.url.includes("generativelanguage"))!.body!).contents[0].parts[0].text;
    expect(prompt).toMatch(/例文は不要/);
  });

  it("キーが無ければ AI には聞かず、手入力の案内", async () => {
    clearLookupCache();
    const http = mockHttp([
      ["wiktionary", () => missing],
      ["dictionaryapi", () => ({ status: 404, text: "{}" })],
    ]);
    const r = await lookupWord(http, "zzz yummy", opts);
    expect(r.candidates).toEqual([]);
    expect(http.calls.some((c) => c.url.includes("generativelanguage"))).toBe(false);
  });

  it("AI が空配列なら推定できなかった旨を表示", async () => {
    clearLookupCache();
    const http = mockHttp([
      ["wiktionary", () => missing],
      ["dictionaryapi", () => ({ status: 404, text: "{}" })],
      ["generativelanguage", () => ({ status: 200, text: geminiReply("[]") })],
    ]);
    const r = await lookupWord(http, "qwrtx", { ...opts, ai: GEM });
    expect(r.candidates).toEqual([]);
    expect(r.warnings.join()).toMatch(/couldn.t determine a meaning/);
  });
});