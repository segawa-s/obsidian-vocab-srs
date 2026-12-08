// Free Dictionary API (https://dictionaryapi.dev/) — 無料・APIキー不要。データ出典は Wiktionary（CC BY-SA）。

import { t } from "../i18n";
import { ApiError, HttpFn, safeRequest } from "./http";
import { DictionaryResult, SenseCandidate } from "./types";
import { nowIso } from "./ids";

export const DICTIONARY_PROVIDER = "Free Dictionary API (dictionaryapi.dev / Wiktionary)";

interface RawDefinition {
  definition?: string;
  example?: string;
}
interface RawMeaning {
  partOfSpeech?: string;
  definitions?: RawDefinition[];
}
interface RawEntry {
  word?: string;
  phonetic?: string;
  phonetics?: { text?: string; audio?: string }[];
  meanings?: RawMeaning[];
  sourceUrls?: string[];
  license?: { name?: string; url?: string };
}

export function parseDictionaryResponse(word: string, json: unknown): DictionaryResult {
  if (!Array.isArray(json)) throw new ApiError("bad_response", t("core.err.dictBadFormat"));
  const entries = json as RawEntry[];
  const fetchedAt = nowIso();
  const sourceUrls = [...new Set(entries.flatMap((e) => e.sourceUrls ?? []))];
  const license = entries.find((e) => e.license?.name)?.license?.name;
  const candidates: SenseCandidate[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    for (const m of e.meanings ?? []) {
      const pos = (m.partOfSpeech ?? "other").toLowerCase();
      for (const d of m.definitions ?? []) {
        const def = d.definition?.trim();
        if (!def) continue;
        const key = pos + "|" + def.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({
          pos,
          meaning_ja: "",
          definition_en: def,
          example_en: d.example?.trim() || undefined,
          source: "api",
          source_info: { provider: DICTIONARY_PROVIDER, url: sourceUrls[0], license, fetched_at: fetchedAt },
        });
      }
    }
  }
  const phonetics = entries.flatMap((e) => e.phonetics ?? []);
  const pronunciation = entries.find((e) => e.phonetic)?.phonetic ?? phonetics.find((p) => p.text)?.text;
  const audio = phonetics.find((p) => p.audio && /^https:\/\//.test(p.audio))?.audio;
  return { word: entries[0]?.word ?? word, pronunciation, audio, candidates, sourceUrls, license };
}

export async function fetchDictionary(http: HttpFn, word: string, retryDelayMs = 700): Promise<DictionaryResult> {
  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
  let res = await safeRequest(http, { url });
  // このAPIは一時的に 502 などを返すことがあるので、サーバーエラーは1回だけ再試行する
  if (res.status >= 500) {
    await new Promise((r) => window.setTimeout(r, retryDelayMs));
    res = await safeRequest(http, { url });
  }
  if (res.status === 404) throw new ApiError("not_found", t("core.err.dictNotFound", { word }));
  if (res.status === 429) throw new ApiError("rate_limit", t("core.err.dictRateLimit"));
  if (res.status < 200 || res.status >= 300) throw new ApiError("http", t("core.err.dictHttp", { status: res.status }));
  let json: unknown;
  try {
    json = JSON.parse(res.text);
  } catch {
    throw new ApiError("bad_response", t("core.err.dictParse"));
  }
  return parseDictionaryResponse(word, json);
}
