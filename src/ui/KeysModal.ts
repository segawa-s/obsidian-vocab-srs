// キーボード操作の一覧（ダッシュボードで ? を押す、または「キーボード操作」から開く）。PC 向け。

import { App, Modal } from "obsidian";
import { t } from "../i18n";

/** [キー, 説明のキー] の組。キーは表示のまま（複数は配列） */
const SECTIONS: { title: string; rows: [string[], string][] }[] = [
  {
    title: "home.keysHome",
    rows: [
      [["Enter"], "home.keyStart"],
      [["N"], "home.keyAdd"],
      [["L"], "home.keyList"],
      [["/"], "home.keySearch"],
      [["1", "–", "9"], "home.keyDeckNum"],
      [["←", "→"], "home.keyDeckStep"],
      [["?"], "home.keyHelp"],
    ],
  },
  {
    title: "home.keysList",
    rows: [
      [["/"], "home.keyListSearch"],
      [["Esc"], "home.keyListBack"],
    ],
  },
  {
    title: "home.keysReview",
    rows: [
      [["Space"], "home.keyShow"],
      [["1", "–", "4"], "home.keyRate"],
      [["Esc"], "home.keyReviewBack"],
    ],
  },
];

export class KeysModal extends Modal {
  constructor(app: App) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vocab-keys-modal");
    this.titleEl.setText(t("home.keysTitle"));
    const el = this.contentEl;
    for (const sec of SECTIONS) {
      const box = el.createEl("section", { cls: "vocab-keys-section" });
      box.createEl("h3", { text: t(sec.title) });
      const dl = box.createEl("dl", { cls: "vocab-keys" });
      for (const [keys, desc] of sec.rows) {
        const dt = dl.createEl("dt");
        for (const k of keys) {
          if (k === "–") dt.createSpan({ cls: "vocab-keys-sep", text: "–" });
          else dt.createEl("kbd", { cls: "vocab-kbd", text: k });
        }
        dl.createEl("dd", { text: t(desc) });
      }
    }
    el.createEl("p", { cls: "vocab-muted", text: t("home.keysNote") });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
