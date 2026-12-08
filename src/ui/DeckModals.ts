// 単語帳の名前変更・削除（ダッシュボードの長押し／右クリック、設定画面から開く）

import { App, Menu, Modal, Notice } from "obsidian";
import type VocabPlugin from "../main";
import { deckRemovable } from "../core/decks";
import { t } from "../i18n";

export class DeckRenameModal extends Modal {
  constructor(
    app: App,
    private plugin: VocabPlugin,
    private n: number,
  ) {
    super(app);
  }

  onOpen(): void {
    const p = this.plugin;
    this.modalEl.addClass("vocab-modal");
    this.titleEl.setText(t("decks.renameTitle"));
    const input = this.contentEl.createEl("input", { type: "text", cls: "vocab-input", attr: { maxlength: "40", placeholder: String(this.n), "aria-label": t("decks.nameLabel") } });
    input.value = p.settings.deckNames[this.n - 1] ?? "";
    const save = async () => {
      await p.renameDeck(this.n, input.value);
      this.close();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        void save();
      }
    });
    const bar = this.contentEl.createDiv({ cls: "vocab-actions" });
    bar.createEl("button", { text: t("common.back") }).addEventListener("click", () => this.close());
    bar.createEl("button", { cls: "mod-cta", text: t("decks.save") }).addEventListener("click", () => void save());
    window.setTimeout(() => input.select(), 50);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** 削除の確認。単語が入っていれば、移す先を選ぶか、単語ごとゴミ箱へ送るかを選ぶ */
export class DeckDeleteModal extends Modal {
  private busy = false;

  constructor(
    app: App,
    private plugin: VocabPlugin,
    private n: number,
    private onDone?: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const p = this.plugin;
    const n = this.n;
    const el = this.contentEl;
    this.modalEl.addClass("vocab-modal", "vocab-deck-delete");
    const name = p.deckLabel(n);
    this.titleEl.setText(t("decks.deleteTitle", { name }));
    const words = p.deckWordCount(n);
    let mode: "move" | "trash" = "move";
    // 移す先：削除する単語帳以外で使えるもの（単語帳 1 は常に使える）
    const targets = Array.from({ length: p.deckCount() }, (_, i) => i + 1).filter((x) => x !== n && p.deckUsable(x));
    let moveTo = targets[0] ?? 1;
    let warn: HTMLElement | null = null;
    let sel: HTMLSelectElement | null = null;
    let ok: HTMLButtonElement | null = null;

    if (!words) el.createEl("p", { text: t("decks.deleteEmpty") });
    else {
      el.createEl("p", { text: t("decks.deleteHasWords", { n: words }) });
      const form = el.createDiv({ cls: "vocab-deck-delete-options", attr: { role: "radiogroup" } });
      const opt = (value: typeof mode, label: string) => {
        const row = form.createEl("label", { cls: "vocab-deck-delete-option" });
        const r = row.createEl("input", { type: "radio", attr: { name: "vocab-deck-delete", value } });
        r.checked = value === mode;
        row.createSpan({ text: label });
        r.addEventListener("change", () => {
          if (!r.checked) return;
          mode = value;
          if (sel) sel.disabled = mode !== "move";
          warn?.toggle(mode === "trash");
          ok?.setText(mode === "trash" ? t("decks.deleteWithWords", { n: words }) : t("decks.delete"));
        });
        return row;
      };
      const moveRow = opt("move", t("decks.optMove"));
      sel = moveRow.createEl("select", { cls: "dropdown", attr: { "aria-label": t("decks.moveTo") } });
      for (const x of targets) sel.createEl("option", { value: String(x), text: p.deckLabel(x) });
      const s = sel;
      s.value = String(moveTo);
      s.addEventListener("change", () => (moveTo = Number(s.value)));
      opt("trash", t("decks.optTrash"));
      warn = el.createDiv({ cls: "vocab-dup is-same", text: t("decks.trashWarning", { n: words }) });
      warn.hide();
    }
    el.createDiv({ cls: "vocab-muted", text: t("decks.renumberNote") });

    const bar = el.createDiv({ cls: "vocab-actions" });
    bar.createEl("button", { text: t("common.back") }).addEventListener("click", () => this.close());
    const btn = bar.createEl("button", { cls: "mod-warning", text: t("decks.delete") });
    ok = btn;
    btn.addEventListener("click", () => void this.run(btn, mode, moveTo));
  }

  private async run(btn: HTMLButtonElement, mode: "move" | "trash", moveTo: number): Promise<void> {
    const p = this.plugin;
    const n = this.n;
    const name = p.deckLabel(n);
    {
      if (this.busy) return;
      this.busy = true;
      btn.disabled = true;
      try {
        const r = await p.deleteDeck(n, mode === "trash" ? { trash: true } : { moveTo });
        new Notice(mode === "trash" ? t("decks.deletedTrash", { name, n: r.trashed }) : t("decks.deletedMoved", { name, n: r.moved }));
        this.close();
        this.onDone?.();
      } catch (e) {
        new Notice(t("decks.deleteFailed", { error: (e as Error).message }));
        this.busy = false;
        btn.disabled = false;
      }
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** 単語帳ボタンの長押し／右クリックで出すメニュー */
export function openDeckMenu(plugin: VocabPlugin, n: number, pos: { x: number; y: number }): void {
  const menu = new Menu();
  menu.addItem((i) =>
    i
      .setTitle(t("decks.rename"))
      .setIcon("pencil")
      .onClick(() => new DeckRenameModal(plugin.app, plugin, n).open()),
  );
  if (deckRemovable(n, plugin.deckCount())) {
    menu.addItem((i) =>
      i
        .setTitle(t("decks.delete"))
        .setIcon("trash")
        .setWarning(true)
        .onClick(() => new DeckDeleteModal(plugin.app, plugin, n).open()),
    );
  }
  menu.showAtPosition(pos);
}
