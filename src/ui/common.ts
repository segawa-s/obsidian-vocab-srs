import { App, Modal, setIcon } from "obsidian";
import { ReviewExample, splitByRanges } from "../core/examples";
import { Sense, WordData } from "../core/types";
import { posLabel, representativeByPos } from "../core/senses";
import { localDateKey } from "../core/srs";
import { t } from "../i18n";

/** 文字を入力中か（キー操作を横取りしないための判定） */
export function typingInField(): boolean {
  const el = activeDocument.activeElement as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

export function fmtDate(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : localDateKey(d);
}

export function sourceBadge(el: HTMLElement, s: Pick<Sense, "source" | "edited" | "source_info">): void {
  const aiTr = s.source === "api" && !!s.source_info?.translated_by;
  const base = s.source === "manual" ? t("common.sourceManual") : s.source === "ai" ? t("common.sourceAi") : aiTr ? t("common.sourceDictAiTr") : t("common.sourceDict");
  const label = s.edited && s.source !== "manual" ? t("common.sourceEdited", { base }) : base;
  el.createSpan({ cls: `vocab-badge vocab-src-${s.source}${aiTr ? " is-ai-tr" : ""}${s.edited ? " is-edited" : ""}`, text: label, attr: { title: s.source_info?.provider ?? "" } });
}

export interface SummaryOptions {
  maxPerPos?: number;
  showContexts?: boolean;
  showExamples?: boolean;
}

/** 登録済み単語の語義を品詞ごとに表示（代表 n 件＋残りは折りたたみ） */
export function renderWordSummary(el: HTMLElement, data: WordData, opts: SummaryOptions = {}): void {
  const n = opts.maxPerPos ?? 3;
  const groups = representativeByPos(data.senses, n);
  if (!groups.length) el.createDiv({ cls: "vocab-muted", text: t("common.noSenses") });
  for (const g of groups) {
    const box = el.createDiv({ cls: "vocab-posgroup" });
    box.createDiv({ cls: "vocab-pos", text: posLabel(g.pos) });
    const ol = box.createEl("ol", { cls: "vocab-senses" });
    const item = (s: Sense, parent: HTMLElement) => {
      const li = parent.createEl("li");
      li.createSpan({ cls: "vocab-meaning", text: s.meaning_ja || t("common.noTranslation") });
      sourceBadge(li, s);
      if (opts.showExamples !== false && s.example_en) li.createDiv({ cls: "vocab-example", text: s.example_en });
    };
    g.senses.forEach((s) => item(s, ol));
    if (g.rest.length) {
      const det = box.createEl("details", { cls: "vocab-more" });
      det.createEl("summary", { text: t("common.moreSenses", { n: g.rest.length }) });
      const ol2 = det.createEl("ol", { cls: "vocab-senses", attr: { start: String(n + 1) } });
      g.rest.forEach((s) => item(s, ol2));
    }
  }
  if (opts.showContexts !== false && data.contexts.length) {
    const box = el.createDiv({ cls: "vocab-contexts" });
    box.createDiv({ cls: "vocab-pos", text: t("common.contextsHeading") });
    for (const c of data.contexts) {
      const row = box.createDiv({ cls: "vocab-context" });
      row.createDiv({ cls: "vocab-example", text: c.sentence });
      if (c.translation) row.createDiv({ cls: "vocab-muted", text: c.translation });
      const meta = [fmtDate(c.registered_at), c.note].filter((x) => x).join(t("common.metaSep"));
      if (meta) row.createDiv({ cls: "vocab-meta", text: meta });
    }
  }
}

/** 単語帳の選択欄（ラベル付きのドロップダウン） */
export function deckPicker(parent: HTMLElement, decks: { n: number; label: string; locked?: boolean }[], current: number, onChange: (n: number) => void): HTMLSelectElement {
  const f = parent.createDiv({ cls: "vocab-deck-pick" });
  const id = `vocab-deck-${Math.random().toString(36).slice(2, 8)}`;
  f.createEl("label", { text: t("common.deck"), attr: { for: id } });
  const sel = f.createEl("select", { cls: "dropdown", attr: { id } });
  for (const d of decks) {
    const o = sel.createEl("option", { value: String(d.n), text: d.locked ? t("common.deckPro", { name: d.label }) : d.label });
    o.disabled = !!d.locked;
  }
  sel.value = String(current);
  sel.addEventListener("change", () => onChange(Number(sel.value)));
  return sel;
}

export function iconButton(parent: HTMLElement, icon: string, text: string, cls = "", onClick?: () => void | Promise<unknown>): HTMLButtonElement {
  const b = parent.createEl("button", { cls: `vocab-btn ${cls}` });
  const ic = b.createSpan({ cls: "vocab-btn-icon" });
  setIcon(ic, icon);
  b.createSpan({ text });
  if (onClick) b.addEventListener("click", () => void onClick());
  return b;
}

export class ConfirmModal extends Modal {
  private resolved = false;
  constructor(
    app: App,
    private title: string,
    private build: (el: HTMLElement) => void,
    private okText: string,
    private resolve: (ok: boolean) => void,
    private cancelText = t("common.back"),
  ) {
    super(app);
  }

  static ask(app: App, title: string, build: (el: HTMLElement) => void, okText = t("common.ok"), cancelText = t("common.back")): Promise<boolean> {
    return new Promise((res) => new ConfirmModal(app, title, build, okText, res, cancelText).open());
  }

  onOpen(): void {
    this.modalEl.addClass("vocab-modal");
    this.titleEl.setText(this.title);
    this.build(this.contentEl);
    const bar = this.contentEl.createDiv({ cls: "vocab-actions" });
    bar.createEl("button", { text: this.cancelText }).addEventListener("click", () => this.close());
    bar.createEl("button", { cls: "mod-cta", text: this.okText }).addEventListener("click", () => {
      this.resolved = true;
      this.resolve(true);
      this.close();
    });
  }

  onClose(): void {
    if (!this.resolved) this.resolve(false);
    this.contentEl.empty();
  }
}

/** 例文を描く。対象語は <mark class="vocab-target"> で色付けする */
export function renderExampleSentence(parent: HTMLElement, ex: ReviewExample, cls: string): HTMLElement {
  const p = parent.createEl("p", { cls, attr: { lang: "en" } });
  for (const [text, hit] of splitByRanges(ex.en, ex.ranges)) {
    if (hit) p.createEl("mark", { cls: "vocab-target", text });
    else p.appendText(text);
  }
  return p;
}
