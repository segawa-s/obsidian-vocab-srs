import { describe, expect, it } from "vitest";
import { CefrIndex } from "../src/core/cefr";
import { CEFR_TABLE } from "../src/data/cefr.generated";

const idx = new CefrIndex(CEFR_TABLE);
const freq = (m: Record<string, number>) => (w: string) => m[w];

describe("CEFR 難易度", () => {
  it("表にある語はそのレベル（推定ではない）", () => {
    expect(idx.levelOf("abandon", "verb", freq({}))).toEqual({ level: "B1", estimated: false });
    expect(idx.levelOf("timid", "adjective", freq({}))).toEqual({ level: "C1", estimated: false });
  });

  it("大文字や別表記（a.m./am）も引ける", () => {
    expect(idx.lookup("Abandon")).toBe("B1");
    expect(idx.lookup("am", "adverb")).toBe("A1");
  });

  it("品詞が表に無ければ、その語の最も易しいレベル", () => {
    expect(idx.lookup("abandon", "noun")).toBe(idx.lookup("abandon"));
  });

  it("表に無い語は頻度レベルから推定し、リスト外は C2", () => {
    expect(idx.levelOf("zzqword", "noun", freq({ zzqword: 2 }))).toEqual({ level: "C1", estimated: true });
    expect(idx.levelOf("zzqword", "noun", freq({}))).toEqual({ level: "C2", estimated: true });
  });

  it("熟語は最も難しい構成語で推定する", () => {
    const r = idx.levelOf("abandon oneself to timid", "phrase", freq({}));
    expect(r).toEqual({ level: "C1", estimated: true });
  });
});
