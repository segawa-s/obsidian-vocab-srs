import { describe, expect, it } from "vitest";
import { syncIgnoreFilters, wordsIgnoreFilter } from "../src/core/graphHide";

describe("グラフビューから単語ノートを隠す（除外するファイル）", () => {
  it("単語フォルダのフィルターを足し、足したことを覚える", () => {
    expect(wordsIgnoreFilter("Vocabulary/")).toBe("Vocabulary/Words/");
    expect(syncIgnoreFilters(["Archive/"], "Vocabulary/Words/", "")).toEqual({ filters: ["Archive/", "Vocabulary/Words/"], added: "Vocabulary/Words/", changed: true });
  });

  it("2回目は何も変えない", () => {
    expect(syncIgnoreFilters(["Vocabulary/Words/"], "Vocabulary/Words/", "Vocabulary/Words/").changed).toBe(false);
  });

  it("オフにすると自分が足した分だけ外す", () => {
    expect(syncIgnoreFilters(["Archive/", "Vocabulary/Words/"], null, "Vocabulary/Words/")).toEqual({ filters: ["Archive/"], added: "", changed: true });
  });

  it("ユーザーが自分で入れていたフィルターは、オフにしても外さない", () => {
    const on = syncIgnoreFilters(["Vocabulary/Words/"], "Vocabulary/Words/", "");
    expect(on).toEqual({ filters: ["Vocabulary/Words/"], added: "", changed: false });
    expect(syncIgnoreFilters(on.filters, null, on.added).filters).toEqual(["Vocabulary/Words/"]);
  });

  it("フォルダ名を変えたら古いフィルターを外して新しいものを足す", () => {
    expect(syncIgnoreFilters(["Vocabulary/Words/"], "English/Words/", "Vocabulary/Words/")).toEqual({ filters: ["English/Words/"], added: "English/Words/", changed: true });
  });
});
