import { describe, expect, it } from "vitest";
import { getLanguage, missingKeys, setLanguage, t } from "../src/i18n";

describe("UI の翻訳", () => {
  it("既定は英語で、日本語に切り替えられる。無いキーはキーのまま", () => {
    expect(getLanguage()).toBe("en");
    expect(t("no.such.key")).toBe("no.such.key");
    setLanguage("ja");
    expect(getLanguage()).toBe("ja");
    setLanguage("en");
  });

  it("英語と日本語で同じキーがそろっている", () => {
    expect(missingKeys()).toEqual({ en: [], ja: [] });
  });
});
