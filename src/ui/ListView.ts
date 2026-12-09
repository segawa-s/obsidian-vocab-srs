// 全単語一覧。検索（英単語・日本語逆引き）、品詞・カテゴリ・習得状況で絞り込み、並び替え。
// 幅が広いとテーブル、狭い（iPhone）とリスト表示。件数が多い場合は100件ずつ追加描画する。

import { ItemView, Scope, WorkspaceLeaf, debounce } from "obsidian";
import type VocabPlugin from "../main";
import { EMPTY_QUERY, ListQuery, SortKey, WordRow, filterRows } from "../core/listQuery";
import { MASTERY_LABEL, Mastery } from "../core/srs";
import { posShort } from "../core/senses";
import { fmtDate, iconButton, typingInField } from "./common";
import { HOME_VIEW } from "./HomeView";
import { isValidWordInput } from "../core/normalize";
import { t } from "../i18n";

export const LIST_VIEW = "vocab-list";
const PAGE = 100;

export class ListView extends ItemView {
  private query: ListQuery = { ...EMPTY_QUERY };
  private layout: "auto" | "table" | "list" = "auto";
  private shown = PAGE;
  private searchEl!: HTMLInputElement;
  private countEl!: HTMLElement;
  private bodyEl!: HTMLElement;
  private filterEls: { pos: HTMLSelectElement; deck: HTMLSelectElement } | null = null;
  private observer: IntersectionObserver | null = null;
  private narrow = false;

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: VocabPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return LIST_VIEW;
  }

  getDisplayText(): string {
    return t("list.title");
  }

  getIcon(): string {
    return "list";
  }

  focusSearch(): void {
    window.setTimeout(() => this.searchEl?.focus(), 50);
  }

  /** キー操作: / で検索欄へ。Esc は入力欄なら（文字があれば消し、無ければ）抜け、それ以外ならダッシュボードへ戻る */
  private registerKeys(): void {
    const scope = new Scope(this.app.scope);
    scope.register([], "/", () => {
      if (typingInField()) return true;
      this.searchEl.focus();
      return false;
    });
    scope.register([], "Escape", () => {
      const el = activeDocument.activeElement as HTMLElement | null;
      if (typingInField()) {
        if (!el || !this.contentEl.contains(el)) return true;
        if (el.instanceOf(HTMLInputElement) && el.value) return true; // 検索欄は Esc で文字が消える（ブラウザ標準）
        el.blur();
        return false;
      }
      void this.plugin.activateView(HOME_VIEW);
      return false;
    });
    this.scope = scope;
  }

  async onOpen(): Promise<void> {
    this.registerKeys();
    const el = this.contentEl;
    el.empty();
    el.addClass("vocab-view", "vocab-list-view");
    const head = el.createDiv({ cls: "vocab-list-head" });
    const row1 = head.createDiv({ cls: "vocab-list-row" });
    this.searchEl = row1.createEl("input", { type: "search", cls: "vocab-input", attr: { placeholder: t("list.searchPlaceholder"), autocapitalize: "off", autocorrect: "off" } });
    const rerun = debounce(() => this.refresh(true), 150, true);
    this.searchEl.addEventListener("input", () => {
      this.query.text = this.searchEl.value;
      rerun();
    });
    iconButton(row1, "plus", t("list.add"), "mod-cta", () => {
      const input = this.searchEl.value.trim();
      this.plugin.openAddModal(isValidWordInput(input) ? { word: input } : undefined);
    });

    const row2 = head.createDiv({ cls: "vocab-list-row vocab-filters" });
    const pos = this.select(row2, [["", t("list.posAll")]], (v) => (this.query.pos = v));
    const deck = this.select(row2, [["", t("list.deckAll")]], (v) => (this.query.deck = Number(v) || 0));
    this.select(
      row2,
      [["", t("list.masteryAll")], ...(Object.keys(MASTERY_LABEL) as Mastery[]).map((m) => [m, MASTERY_LABEL[m]] as [string, string])],
      (v) => (this.query.mastery = v),
    );
    this.select(
      row2,
      [
        ["created_desc", t("list.sortNewest")],
        ["created_asc", t("list.sortOldest")],
        ["alpha", t("list.sortAlpha")],
        ["next_review", t("list.sortNextReview")],
      ],
      (v) => (this.query.sort = v as SortKey),
    );
    this.select(
      row2,
      [
        ["auto", t("list.layoutAuto")],
        ["table", t("list.layoutTable")],
        ["list", t("list.layoutList")],
      ],
      (v) => (this.layout = v as typeof this.layout),
    );
    this.filterEls = { pos, deck };
    this.countEl = head.createDiv({ cls: "vocab-meta" });
    this.bodyEl = el.createDiv({ cls: "vocab-list-body" });

    const ro = new ResizeObserver(() => {
      const n = this.contentEl.clientWidth < 640;
      if (n !== this.narrow) {
        this.narrow = n;
        if (this.layout === "auto") this.refresh(false);
      }
    });
    ro.observe(this.contentEl);
    this.register(() => ro.disconnect());

    const onChange = debounce(() => this.refresh(false), 300, true);
    this.registerEvent(this.plugin.index.on("changed", onChange));
    this.registerEvent(this.plugin.reviews.on("changed", onChange));
    this.registerEvent(this.plugin.events.on("decks", () => this.refresh(false)));
    this.narrow = this.contentEl.clientWidth < 640;
    this.refresh(true);
  }

  async onClose(): Promise<void> {
    this.observer?.disconnect();
  }

  private select(parent: HTMLElement, options: [string, string][], onChange: (v: string) => void): HTMLSelectElement {
    const s = parent.createEl("select", { cls: "dropdown" });
    for (const [v, label] of options) s.createEl("option", { value: v, text: label });
    s.addEventListener("change", () => {
      onChange(s.value);
      this.refresh(true);
    });
    return s;
  }

  private updateFilterOptions(rows: WordRow[]): void {
    if (!this.filterEls) return;
    const fill = (sel: HTMLSelectElement, values: string[], label: (v: string) => string, allText: string) => {
      const cur = sel.value;
      sel.empty();
      sel.createEl("option", { value: "", text: allText });
      for (const v of values) sel.createEl("option", { value: v, text: label(v) });
      sel.value = values.includes(cur) ? cur : "";
    };
    fill(this.filterEls.pos, [...new Set(rows.flatMap((r) => r.pos))].sort(), posShort, t("list.posAll"));
    // 単語帳の絞り込みは、Pro か 1 以外に単語があるときだけ出す
    const decks = this.decksShown();
    this.filterEls.deck.toggle(decks);
    if (!decks) this.query.deck = 0;
    const deckNums = Array.from({ length: Math.max(this.plugin.deckCount(), ...rows.map((r) => r.deck)) }, (_, i) => String(i + 1));
    fill(this.filterEls.deck, deckNums, (v) => this.plugin.deckLabel(Number(v)), t("list.deckAll"));
    this.query.deck = Number(this.filterEls.deck.value) || 0;
  }

  private decksShown(): boolean {
    return this.plugin.decksVisible();
  }

  private refresh(resetPaging: boolean): void {
    if (!this.bodyEl) return;
    if (resetPaging) this.shown = PAGE;
    const all = this.plugin.wordRows();
    this.updateFilterOptions(all);
    const rows = filterRows(all, this.query);
    this.countEl.setText(t("list.count", { shown: rows.length, total: all.length }) + (this.plugin.index.ready ? "" : t("list.loading")));
    this.observer?.disconnect();
    this.bodyEl.empty();

    if (this.plugin.index.broken.size) {
      const warn = this.bodyEl.createDiv({ cls: "vocab-dup is-same" });
      warn.createDiv({ text: t("list.brokenNotes") });
      for (const b of this.plugin.index.broken.values()) {
        const a = warn.createEl("a", { text: `${b.path} — ${b.error}`, href: "#" });
        a.addEventListener("click", (e) => {
          e.preventDefault();
          void this.app.workspace.openLinkText(b.path, "", false);
        });
        warn.createEl("br");
      }
    }

    if (!rows.length) {
      this.bodyEl.createDiv({ cls: "vocab-muted vocab-empty", text: all.length ? t("list.noMatch") : t("list.empty") });
      return;
    }
    const useList = this.layout === "list" || (this.layout === "auto" && this.narrow);
    const page = rows.slice(0, this.shown);
    if (useList) this.renderList(page);
    else this.renderTable(page);

    if (rows.length > this.shown) {
      const more = this.bodyEl.createEl("button", { cls: "vocab-btn vocab-more-btn", text: t("list.showMore", { n: rows.length - this.shown }) });
      more.addEventListener("click", () => this.loadMore());
      this.observer = new IntersectionObserver((ents) => {
        if (ents.some((e) => e.isIntersecting)) this.loadMore();
      });
      this.observer.observe(more);
    }
  }

  private loadMore(): void {
    const top = this.contentEl.scrollTop;
    this.shown += PAGE;
    this.refresh(false);
    this.contentEl.scrollTop = top;
  }

  private openRow(r: WordRow): void {
    void this.plugin.openWord(r.path);
  }

  private renderTable(rows: WordRow[]): void {
    const table = this.bodyEl.createEl("table", { cls: "vocab-table" });
    const tr = table.createEl("thead").createEl("tr");
    const decks = this.decksShown();
    const heads = [t("list.colWord"), t("list.colPos"), t("list.colMeaning"), ...(decks ? [t("list.colDeck")] : []), t("list.colAdded"), t("list.colMastery"), t("list.colNextReview")];
    for (const h of heads) tr.createEl("th", { text: h });
    const tb = table.createEl("tbody");
    for (const r of rows) {
      const row = tb.createEl("tr", { cls: "vocab-row" });
      row.createEl("td", { cls: "vocab-row-word", text: r.word });
      row.createEl("td", { text: r.pos.map(posShort).join(t("common.posSep")) });
      row.createEl("td", { text: r.meaning });
      if (decks) row.createEl("td", { text: this.plugin.deckLabel(r.deck) });
      row.createEl("td", { text: fmtDate(r.createdAt) });
      row.createEl("td").createSpan({ cls: `vocab-badge is-${r.mastery}`, text: MASTERY_LABEL[r.mastery] });
      row.createEl("td", { text: r.nextReview ? fmtDate(r.nextReview.toISOString()) : "—" });
      row.addEventListener("click", () => this.openRow(r));
    }
  }

  private renderList(rows: WordRow[]): void {
    const decks = this.decksShown();
    const list = this.bodyEl.createDiv({ cls: "vocab-cards" });
    for (const r of rows) {
      const item = list.createDiv({ cls: "vocab-list-item" });
      const top = item.createDiv({ cls: "vocab-list-item-top" });
      top.createSpan({ cls: "vocab-row-word", text: r.word });
      top.createSpan({ cls: "vocab-muted", text: ` ${r.pos.map(posShort).join(t("common.posSep"))}` });
      top.createSpan({ cls: `vocab-badge is-${r.mastery}`, text: MASTERY_LABEL[r.mastery] });
      item.createDiv({ cls: "vocab-list-meaning", text: r.meaning });
      const meta = [decks ? this.plugin.deckLabel(r.deck) : "", t("list.metaAdded", { date: fmtDate(r.createdAt) }), r.nextReview ? t("list.metaNext", { date: fmtDate(r.nextReview.toISOString()) }) : ""].filter((x) => x).join(t("common.metaSep"));
      item.createDiv({ cls: "vocab-meta", text: meta });
      item.addEventListener("click", () => this.openRow(r));
    }
  }
}
