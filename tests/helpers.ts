import { readFileSync } from "fs";
import { join } from "path";
import { HttpFn, HttpRequest } from "../src/core/http";

export const conductJson = readFileSync(join(__dirname, "fixtures", "conduct.json"), "utf8");

export function geminiReply(text: string): string {
  return JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] });
}

/** URLの部分一致でレスポンスを返すモックHTTP。呼び出し履歴を記録する */
export function mockHttp(routes: [string, (req: HttpRequest) => { status: number; text: string } | Error][]): HttpFn & { calls: HttpRequest[] } {
  const calls: HttpRequest[] = [];
  const fn = (async (req: HttpRequest) => {
    calls.push(req);
    for (const [frag, handler] of routes) {
      if (req.url.includes(frag)) {
        const r = handler(req);
        if (r instanceof Error) throw r;
        return r;
      }
    }
    throw new Error("no route: " + req.url);
  }) as HttpFn & { calls: HttpRequest[] };
  fn.calls = calls;
  return fn;
}
