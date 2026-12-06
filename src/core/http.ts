import { t } from "../i18n";
// HTTP抽象。実行時は Obsidian の requestUrl（CORS制約なし・iOS対応）を注入し、テストではモックを使う。

export interface HttpRequest {
  url: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  status: number;
  text: string;
}

export type HttpFn = (req: HttpRequest) => Promise<HttpResponse>;

export type ApiErrorKind = "offline" | "not_found" | "rate_limit" | "auth" | "no_key" | "bad_response" | "http";

export class ApiError extends Error {
  constructor(
    public kind: ApiErrorKind,
    message: string,
  ) {
    super(message);
  }
}

/** ネットワーク例外を ApiError(offline) に変換して実行する */
export async function safeRequest(http: HttpFn, req: HttpRequest): Promise<HttpResponse> {
  try {
    return await http(req);
  } catch (e) {
    throw new ApiError("offline", t("core.err.offline", { msg: String((e as Error).message ?? e) }));
  }
}
