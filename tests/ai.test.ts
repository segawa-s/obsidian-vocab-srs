import { describe, expect, it } from "vitest";
import { AiConfig, aiReady, callAI, chatUrl, parseAiJsonArray } from "../src/core/ai";
import { generateExamples } from "../src/core/examples";
import { translateCandidates } from "../src/core/gemini";
import { mockHttp } from "./helpers";

const DS: AiConfig = { name: "DeepSeek", format: "openai", baseUrl: "https://api.deepseek.com", model: "deepseek-v4-flash", apiKey: "sk-test" };
const chatReply = (content: string) => JSON.stringify({ choices: [{ message: { role: "assistant", content } }] });

describe("OpenAI 互換 API（DeepSeek など）", () => {
  it("chat/completions に Bearer キー・モデル・JSON モードで送る", async () => {
    const http = mockHttp([["api.deepseek.com", () => ({ status: 200, text: chatReply('{"items":[{"index":0,"meaning_ja":"行う"}]}') })]]);
    const r = await translateCandidates(http, DS, "conduct", [{ pos: "verb", meaning_ja: "", definition_en: "To carry out", source: "api" }]);
    expect(r[0].meaning_ja).toBe("行う");
    const req = http.calls[0];
    expect(req.url).toBe("https://api.deepseek.com/chat/completions");
    expect(req.headers?.Authorization).toBe("Bearer sk-test");
    const body = JSON.parse(req.body!);
    expect(body.model).toBe("deepseek-v4-flash");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0].content).toMatch(/JSON/);
  });
  it("JSON モード非対応（400）なら JSON モード無しで再送する", async () => {
    let n = 0;
    const http = mockHttp([["example.com", () => (++n === 1 ? { status: 400, text: "response_format is not supported" } : { status: 200, text: chatReply("```json\n[{\"index\":0,\"en\":\"Rates stimulate growth.\",\"ja\":\"x\",\"hl\":[\"stimulate\"]}]\n```") })]]);
    const r = await generateExamples(http, { ...DS, baseUrl: "https://example.com/v1/" }, [{ word: "stimulate", pos: "verb", meaning_ja: "刺激する" }]);
    expect(http.calls).toHaveLength(2);
    expect(JSON.parse(http.calls[1].body!).response_format).toBeUndefined();
    expect(r[0].hl).toEqual(["stimulate"]);
  });
  it("402（残高不足）・401・429 をわかるエラーにする", async () => {
    for (const [status, kind, msg] of [[402, "auth", /balance/], [401, "auth", /key is invalid/], [429, "rate_limit", /usage limit/]] as const) {
      const http = mockHttp([["deepseek", () => ({ status, text: "{}" })]]);
      await expect(callAI(http, DS, "hi")).rejects.toMatchObject({ kind, message: expect.stringMatching(msg) });
    }
  });
  it("キー不要のローカル API は Authorization を付けない", async () => {
    const http = mockHttp([["localhost", () => ({ status: 200, text: chatReply("[]") })]]);
    await callAI(http, { name: "Ollama", format: "openai", baseUrl: "http://localhost:11434/v1", model: "m", apiKey: "" }, "hi");
    expect(http.calls[0].headers?.Authorization).toBeUndefined();
  });
});

describe("設定と応答の解析", () => {
  it("URL・モデル・キーが揃っているときだけ使える", () => {
    expect(aiReady(DS)).toBe(true);
    expect(aiReady({ ...DS, model: "" })).toBe(false);
    expect(aiReady({ ...DS, baseUrl: "api.deepseek.com" })).toBe(false);
    expect(aiReady({ ...DS, apiKey: "" })).toBe(false);
    expect(aiReady({ ...DS, apiKey: "" }, false)).toBe(true);
  });
  it("URL の末尾に /chat/completions を付ける（既にあれば付けない）", () => {
    expect(chatUrl("https://a.com/v1/")).toBe("https://a.com/v1/chat/completions");
    expect(chatUrl("https://a.com/v1/chat/completions")).toBe("https://a.com/v1/chat/completions");
  });
  it("前後に説明文があっても JSON 配列を取り出す", () => {
    expect(parseAiJsonArray('はい、どうぞ。\n[{"a":1}]\n以上です')).toEqual([{ a: 1 }]);
    expect(parseAiJsonArray('{"items":[1,2]}')).toEqual([1, 2]);
  });
});
