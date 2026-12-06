// AI の呼び出し口。Gemini と「OpenAI 互換」（DeepSeek・OpenAI・OpenRouter・Groq・Ollama など）に対応する。
// 送るのはプロンプト1つだけ。応答の本文テキストを返し、解析は呼び出し側が行う。

import { ApiError, HttpFn, safeRequest } from "./http";
import { t } from "../i18n";

export type AiFormat = "gemini" | "openai";

export interface AiConfig {
  /** 表示名（エラーメッセージ・AI推定の出典に使う） */
  name: string;
  format: AiFormat;
  /** openai 形式のみ。例: https://api.deepseek.com （末尾の /chat/completions は不要） */
  baseUrl: string;
  model: string;
  /** ローカル（Ollama など）では空でもよい */
  apiKey: string;
}

export interface AiPreset {
  id: string;
  name: string;
  format: AiFormat;
  baseUrl: string;
  /** 既定のモデル名。空ならユーザーが入力する */
  model: string;
  needsKey: boolean;
  note: string;
}

/** 表示名・説明は表示言語に合わせて毎回引く（name は固有名詞ならそのまま、翻訳キーなら t() を通す） */
function preset(p: Omit<AiPreset, "name" | "note">, name: string | { key: string }, noteKey: string): AiPreset {
  return {
    ...p,
    get name() {
      return typeof name === "string" ? name : t(name.key);
    },
    get note() {
      return t(noteKey);
    },
  };
}

export const AI_PRESETS: AiPreset[] = [
  preset({ id: "gemini", format: "gemini", baseUrl: "", model: "gemini-3.5-flash-lite", needsKey: true }, "Gemini", "ai.noteGemini"),
  preset({ id: "deepseek", format: "openai", baseUrl: "https://api.deepseek.com", model: "deepseek-v4-flash", needsKey: true }, "DeepSeek", "ai.noteDeepseek"),
  preset({ id: "openai", format: "openai", baseUrl: "https://api.openai.com/v1", model: "", needsKey: true }, "OpenAI", "ai.noteOpenai"),
  preset({ id: "openrouter", format: "openai", baseUrl: "https://openrouter.ai/api/v1", model: "", needsKey: true }, "OpenRouter", "ai.noteOpenrouter"),
  preset({ id: "groq", format: "openai", baseUrl: "https://api.groq.com/openai/v1", model: "", needsKey: true }, "Groq", "ai.noteGroq"),
  preset({ id: "ollama", format: "openai", baseUrl: "http://localhost:11434/v1", model: "", needsKey: false }, { key: "ai.presetOllama" }, "ai.noteOllama"),
  preset({ id: "custom", format: "openai", baseUrl: "", model: "", needsKey: false }, { key: "ai.presetCustom" }, "ai.noteCustom"),
];

export function presetOf(id: string): AiPreset {
  return AI_PRESETS.find((p) => p.id === id) ?? AI_PRESETS[0];
}

/** 呼び出せる設定か（キー・モデル・URL が揃っているか） */
export function aiReady(cfg: AiConfig | null, needsKey = true): cfg is AiConfig {
  if (!cfg || !cfg.model.trim()) return false;
  if (cfg.format === "openai" && !/^https?:\/\//.test(cfg.baseUrl.trim())) return false;
  return !needsKey || !!cfg.apiKey;
}

export function chatUrl(baseUrl: string): string {
  const b = baseUrl.trim().replace(/\/+$/, "");
  return /\/chat\/completions$/.test(b) ? b : `${b}/chat/completions`;
}

function statusError(cfg: AiConfig, status: number, text: string): ApiError | null {
  if (status >= 200 && status < 300) return null;
  if (status === 429) return new ApiError("rate_limit", t("ai.rateLimit", { name: cfg.name }));
  if (status === 401 || status === 403 || (status === 400 && /API_KEY_INVALID|API key not valid|invalid api key|authentication/i.test(text)))
    return new ApiError("auth", t("ai.invalidKey", { name: cfg.name }));
  if (status === 402) return new ApiError("auth", t("ai.noBalance", { name: cfg.name }));
  if (status === 404 || (status === 400 && /model/i.test(text) && /not.?(exist|found)|invalid|unknown/i.test(text)))
    return new ApiError("http", t("ai.modelNotFound", { name: cfg.name, model: cfg.model }));
  return new ApiError("http", t("ai.httpError", { name: cfg.name, status }));
}

function parseJson(cfg: AiConfig, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError("bad_response", t("ai.unparsable", { name: cfg.name }));
  }
}

/** Gemini generateContent 応答から本文テキストを取り出す */
export function extractGeminiText(json: unknown): string {
  const j = json as { candidates?: { content?: { parts?: { text?: string }[] } }[]; promptFeedback?: { blockReason?: string } };
  if (j?.promptFeedback?.blockReason) throw new ApiError("bad_response", t("ai.refused", { reason: j.promptFeedback.blockReason }));
  const text = j?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  if (!text.trim()) throw new ApiError("bad_response", t("ai.empty"));
  return text;
}

/** OpenAI 互換の chat/completions 応答から本文テキストを取り出す */
export function extractChatText(json: unknown): string {
  const j = json as { choices?: { message?: { content?: string | { text?: string }[] } }[]; error?: { message?: string } };
  if (j?.error?.message) throw new ApiError("bad_response", t("ai.aiError", { message: j.error.message }));
  const c = j?.choices?.[0]?.message?.content;
  const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : "";
  if (!text.trim()) throw new ApiError("bad_response", t("ai.empty"));
  return text;
}

async function callGeminiApi(http: HttpFn, cfg: AiConfig, prompt: string): Promise<string> {
  const res = await safeRequest(http, {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`,
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
    }),
  });
  const err = statusError(cfg, res.status, res.text);
  if (err) throw err;
  return extractGeminiText(parseJson(cfg, res.text));
}

// JSON モード（response_format: json_object）は最上位がオブジェクトである必要があるため、配列を items で包ませる。
// 解析側はオブジェクト内の配列を取り出すので、包まれていても包まれていなくても読める。
const JSON_WRAP = '\n\n出力は {"items": [ ... ]} の形の JSON オブジェクトにしてください（説明文は不要）。';

async function callChatApi(http: HttpFn, cfg: AiConfig, prompt: string): Promise<string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  const body = (jsonMode: boolean) =>
    JSON.stringify({
      model: cfg.model,
      messages: [{ role: "user", content: prompt + JSON_WRAP }],
      temperature: 0.2,
      max_tokens: 4096,
      stream: false,
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
    });
  const url = chatUrl(cfg.baseUrl);
  let res = await safeRequest(http, { url, method: "POST", headers, body: body(true) });
  // JSON モードに対応していない API もあるので、400 なら JSON モード無しでもう一度だけ試す
  if (res.status === 400 && /response_format|json_object|json mode/i.test(res.text)) res = await safeRequest(http, { url, method: "POST", headers, body: body(false) });
  const err = statusError(cfg, res.status, res.text);
  if (err) throw err;
  return extractChatText(parseJson(cfg, res.text));
}

/** プロンプトを送り、応答の本文テキストを返す */
export async function callAI(http: HttpFn, cfg: AiConfig, prompt: string): Promise<string> {
  if (cfg.format === "gemini") {
    if (!cfg.apiKey) throw new ApiError("no_key", t("ai.geminiKeyMissing"));
    return callGeminiApi(http, cfg, prompt);
  }
  if (!/^https?:\/\//.test(cfg.baseUrl.trim())) throw new ApiError("no_key", t("ai.urlMissing", { name: cfg.name }));
  return callChatApi(http, cfg, prompt);
}

/** 応答テキストから JSON 配列を取り出す。コードブロック・前後の説明文・{"items": [...]} の包みに対応 */
export function parseAiJsonArray(text: string): unknown[] {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let v: unknown;
  try {
    v = JSON.parse(cleaned);
  } catch {
    const a = cleaned.search(/[[{]/);
    const b = Math.max(cleaned.lastIndexOf("]"), cleaned.lastIndexOf("}"));
    try {
      v = a >= 0 && b > a ? JSON.parse(cleaned.slice(a, b + 1)) : undefined;
    } catch {
      v = undefined;
    }
    if (v === undefined) throw new ApiError("bad_response", t("ai.notJson"));
  }
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const arr = Object.values(v as Record<string, unknown>).find(Array.isArray);
    v = arr ?? (Object.keys(v).length ? [v] : []);
  }
  if (!Array.isArray(v)) throw new ApiError("bad_response", t("ai.notArray"));
  return v;
}
