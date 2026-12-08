// ホーム（ダッシュボード）。ビューとしても、Dashboard.md の ```vocab-dashboard ブロックとしても表示できる。

import { ItemView, MarkdownRenderChild, Notice, WorkspaceLeaf, debounce, setIcon } from "obsidian";
import type VocabPlugin from "../main";
import { Mastery, buildQueue, masteryLabel, masteryOf } from "../core/srs";
import { iconButton } from "./common";
import { LIST_VIEW } from "./ListView";
import { openDeckMenu } from "./DeckModals";
import { REVIEW_VIEW } from "./ReviewView";
import { t } from "../i18n";

export const HOME_VIEW = "vocab-home";

class DashboardComponent extends MarkdownRenderChild {
  constructor(
    private plugin: VocabPlugin,
    private el: HTMLElement,
  ) {
    super(el);
  }

  onload(): void {
    const rerender = debounce(() => this.render(), 300, true);
    this.registerEvent(this.plugin.index.on("changed", rerender));
    this.registerEvent(this.plugin.reviews.on("changed", rerender));
    this.registerEvent(this.plugin.events.on("decks", rerender));
    this.render();
  }

  render(): void {
    const p = this.plugin;
    const el = this.el;
    el.empty();
    el.addClass("vocab-dashboard");
    renderDeckSwitcher(p, el);
    const now = new Date();
    const q = buildQueue(p.cardRefs(), p.reviews.states(), now, p.settings.newPerDay, p.reviews.allLogs(), undefined, p.queueOptions(now));

    // 今日やること：枚数を文章で示し、その下に開始ボタン
    const todo = q.due.length + q.fresh.length;
    const today = el.createEl("section", { cls: "vocab-today" });
    const line = today.createEl("h2", { cls: "vocab-today-line" });
    if (todo) {
      line.appendText(t("home.todayBefore"));
      line.createSpan({ cls: "vocab-today-num", text: String(todo) });
      line.appendText(t("home.todayAfter"));
    } else line.setText(q.reviewedToday ? t("home.allDone") : t("home.noCards"));
    const parts = today.createDiv({ cls: "vocab-today-parts" });
    const part = (label: string, n: number, cls: string) => {
      const s = parts.createSpan({ cls: `vocab-part ${cls}` });
      s.createSpan({ cls: "vocab-part-dot" });
      s.appendText(`${label} `);
      s.createSpan({ cls: "vocab-num", text: String(n) });
    };
    part(t("home.partDue"), q.due.length, "is-due");
    part(t("home.partNew"), q.fresh.length, "is-new");
    part(t("home.partDone"), q.reviewedToday, "is-done");
    if (q.deferred) today.createDiv({ cls: "vocab-muted", text: t("home.deferred", { n: q.deferred }) });
    const start = iconButton(today, todo ? "play" : "check", todo ? t("home.start") : t("home.openReview"), todo ? "mod-cta vocab-start" : "vocab-start", () => void p.activateView(REVIEW_VIEW));
    start.setAttr("aria-label", todo ? t("home.startAria", { n: todo }) : t("home.openReview"));

    const actions = el.createEl("nav", { cls: "vocab-quick", attr: { "aria-label": t("home.actionsAria") } });
    iconButton(actions, "plus", t("home.addWord"), "vocab-quick-add", () => p.openAddModal());
    iconButton(actions, "list", t("home.allWords"), "", () => void p.activateView(LIST_VIEW));
    iconButton(actions, "search", t("home.search"), "", async () => {
      const leaf = await p.activateView(LIST_VIEW);
      (leaf.view as unknown as { focusSearch?: () => void }).focusSearch?.();
    });

    const states = p.reviews.states();
    const counts: Record<Mastery, number> = { new: 0, learning: 0, review: 0, mastered: 0 };
    for (const ref of p.cardRefs()) counts[masteryOf(states.get(ref.cardId))]++;
    const box = el.createEl("section", { cls: "vocab-progress" });
    const head = box.createDiv({ cls: "vocab-progress-head" });
    head.createEl("h3", { text: t("home.progress") });
    head.createSpan({ cls: "vocab-muted vocab-num", text: t("home.totals", { words: p.deckWordCount(p.activeDeck()), cards: p.cardRefs().length }) });
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const bar = box.createDiv({ cls: "vocab-bar", attr: { role: "img", "aria-label": (Object.keys(counts) as Mastery[]).map((m) => t("home.barItem", { label: masteryLabel(m), n: counts[m] })).join(t("home.barSep")) } });
    (Object.keys(counts) as Mastery[]).forEach((m) => {
      // 少数でも見えるよう最小幅を持たせる
      if (counts[m]) bar.createDiv({ cls: `vocab-bar-seg is-${m}`, attr: { style: `flex-grow:${counts[m] / Math.max(1, total)}` } });
    });
    const legend = box.createDiv({ cls: "vocab-legend" });
    (Object.keys(counts) as Mastery[]).forEach((m) => {
      const s = legend.createSpan({ cls: `vocab-part is-m-${m}` });
      s.createSpan({ cls: "vocab-part-dot" });
      s.appendText(`${masteryLabel(m)} `);
      s.createSpan({ cls: "vocab-num", text: String(counts[m]) });
    });
    if (p.index.broken.size) box.createDiv({ cls: "vocab-dup is-same", text: t("home.broken", { n: p.index.broken.size }) });
    if (!p.index.ready) box.createDiv({ cls: "vocab-muted", text: t("home.loading") });
  }
}

/** 単語帳の切り替え。2 以降は Pro が無いと鍵付きで表示する */
function renderDeckSwitcher(p: VocabPlugin, el: HTMLElement): void {
  const count = p.deckCount();
  const active = p.activeDeck();
  const nav = el.createDiv({ cls: "vocab-decks", attr: { role: "radiogroup", "aria-label": t("home.decksAria") } });
  for (let n = 1; n <= count; n++) {
    const usable = p.deckUsable(n);
    const on = n === active;
    const b = nav.createEl("button", {
      cls: `vocab-deck${on ? " is-on" : ""}${usable ? "" : " is-locked"}`,
      attr: { role: "radio", "aria-checked": String(on), title: usable ? "" : t("home.deckLockedTitle") },
    });
    if (!usable) setIcon(b.createSpan({ cls: "vocab-deck-lock" }), "lock");
    b.createSpan({ cls: "vocab-deck-name", text: p.deckLabel(n) });
    if (usable) b.createSpan({ cls: "vocab-deck-count vocab-num", text: String(p.deckWordCount(n)) });
    // 長押し（スマホ）・右クリック（PC）で名前変更／削除のメニュー
    let pressTimer = 0;
    let longPressed = false;
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openDeckMenu(p, n, { x: e.clientX, y: e.clientY });
    });
    b.addEventListener("touchstart", (e) => {
      longPressed = false;
      const touch = e.touches[0];
      pressTimer = window.setTimeout(() => {
        longPressed = true;
        openDeckMenu(p, n, { x: touch.clientX, y: touch.clientY });
      }, 500);
    }, { passive: true });
    const cancel = () => window.clearTimeout(pressTimer);
    b.addEventListener("touchend", cancel);
    b.addEventListener("touchmove", cancel, { passive: true });
    b.addEventListener("touchcancel", cancel);
    b.addEventListener("click", (e) => {
      if (longPressed) {
        e.preventDefault();
        longPressed = false;
        return;
      }
      if (usable) void p.setActiveDeck(n);
      else new Notice(t("home.deckLocked"));
    });
  }
  // ＋で単語帳を増やす（上限なし）。Pro でなければ案内だけ
  const add = nav.createEl("button", { cls: "vocab-deck vocab-deck-add", attr: { "aria-label": t("home.deckAdd"), title: t("home.deckAdd") } });
  setIcon(add, "plus");
  add.addEventListener("click", () => {
    if (!p.isPro) {
      new Notice(t("home.deckLocked"));
      return;
    }
    void p.addDeck().then((n) => n && new Notice(t("home.deckAdded", { name: p.deckLabel(n) })));
  });
  // 選択中の単語帳が見えるように横スクロール
  window.requestAnimationFrame(() => nav.querySelector<HTMLElement>(".vocab-deck.is-on")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
}

export function renderDashboard(plugin: VocabPlugin, el: HTMLElement): MarkdownRenderChild {
  return new DashboardComponent(plugin, el.createDiv());
}

export class HomeView extends ItemView {
  constructor(
    leaf: WorkspaceLeaf,
    private plugin: VocabPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return HOME_VIEW;
  }

  getDisplayText(): string {
    return t("home.title");
  }

  getIcon(): string {
    return "book-a";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("vocab-view");
    this.addChild(renderDashboard(this.plugin, this.contentEl));
  }
}
