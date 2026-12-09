// 復習画面。1ページ目: 短い英文の中で色の付いた語 → 2ページ目: その意味 → 4段階で評価 → 次へ。
// 例文が無いカードは英単語だけで出題する。終了時に結果を表示。
// キーボード: Space/Enter で次のページ、1〜4 で評価、Esc でダッシュボードへ（評価済みの分は保存済み）。

import { ItemView, Notice, Scope, WorkspaceLeaf } from "obsidian";
import type VocabPlugin from "../main";
import { CardRef, RatingValue, formatInterval, previewIntervals } from "../core/srs";
import { posLabel } from "../core/senses";
import { newId } from "../core/ids";
import { iconButton, renderExampleSentence, typingInField } from "./common";
import { ReviewExample } from "../core/examples";
import { HOME_VIEW } from "./HomeView";
import { t } from "../i18n";

export const REVIEW_VIEW = "vocab-review";

// label は i18n のキー（表示時に t() で引く）
const RATINGS: { v: RatingValue; label: string; cls: string }[] = [
  { v: 1, label: "review.rating.again", cls: "is-again" },
  { v: 2, label: "review.rating.hard", cls: "is-hard" },
  { v: 3, label: "review.rating.good", cls: "is-good" },
  { v: 4, label: "review.rating.easy", cls: "is-easy" },
];

export class ReviewView extends ItemView {
  private queue: CardRef[] = [];
  private pos = 0;
  private flipped = false;
  private results: Record<RatingValue, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  private requeued = new Set<string>();
  private exampleNote = "";
  private session = 0;

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: VocabPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return REVIEW_VIEW;
  }

  getDisplayText(): string {
    return t("review.title");
  }

  getIcon(): string {
    return "layers";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("vocab-view", "vocab-review-view");
    this.registerDomEvent(this.contentEl, "keydown", (e) => this.onKey(e));
    this.contentEl.tabIndex = 0;
    const scope = new Scope(this.app.scope);
    scope.register([], "Escape", () => {
      if (typingInField()) return true;
      void this.plugin.activateView(HOME_VIEW);
      return false;
    });
    this.scope = scope;
    // 例文が届いたら、問題ページを表示中なら描き直す（他端末で作られた例文の同期も含む）
    const onExamples = () => {
      if (!this.flipped && this.queue.length) this.render();
    };
    this.registerEvent(this.plugin.examples.on("changed", onExamples));
    this.registerEvent(this.plugin.examples.on("pending", onExamples));
    // 単語帳を切り替えたら、その単語帳のカードで出題し直す
    this.registerEvent(this.plugin.events.on("decks", () => this.plugin.index.ready && void this.start()));
    if (!this.plugin.index.ready) {
      this.contentEl.setText(t("review.loading"));
      const ref = this.plugin.index.on("changed", () => {
        this.plugin.index.offref(ref);
        void this.start();
      });
      this.registerEvent(ref);
    } else void this.start();
  }

  private async start(): Promise<void> {
    const [queue] = await Promise.all([this.plugin.sessionQueue(new Date()), this.plugin.loadCefr()]);
    this.queue = queue;
    this.pos = 0;
    this.flipped = false;
    this.results = { 1: 0, 2: 0, 3: 0, 4: 0 };
    this.requeued.clear();
    this.exampleNote = "";
    this.render();
    this.contentEl.focus();
    void this.prefetchExamples(++this.session);
  }

  /** セッションのカードのうち例文が無いものを、先頭から10件ずつ作る */
  private async prefetchExamples(session: number): Promise<void> {
    if (!this.plugin.settings.exampleQuiz) return;
    if (!this.plugin.aiConfig()) {
      this.exampleNote = t("review.noAiNote");
      return;
    }
    try {
      await this.plugin.fillExamples(this.queue);
    } catch (e) {
      if (session !== this.session) return;
      this.exampleNote = t("review.exampleFailedNote", { msg: (e as Error).message });
      if (!this.flipped) this.render();
    }
  }

  private example(path: string, senseId: string): ReviewExample | null {
    return this.plugin.settings.exampleQuiz ? this.plugin.reviewExample(path, senseId) : null;
  }

  private sentence(parent: HTMLElement, ex: ReviewExample, cls: string): HTMLElement {
    return renderExampleSentence(parent, ex, cls);
  }

  private current(): { ref: CardRef; data: ReturnType<VocabPlugin["index"]["getByPath"]> } | null {
    while (this.pos < this.queue.length) {
      const ref = this.queue[this.pos];
      const data = this.plugin.index.getByPath(ref.path);
      if (data && data.data.senses.some((s) => s.id === ref.senseId && !s.suspended)) return { ref, data };
      this.pos++; // 復習中に削除・除外された語義は飛ばす
    }
    return null;
  }

  private render(): void {
    const el = this.contentEl;
    el.empty();
    const cur = this.current();
    if (!cur) {
      this.renderDone();
      return;
    }
    const w = cur.data!.data;
    const sense = w.senses.find((s) => s.id === cur.ref.senseId)!;
    const prog = el.createDiv({ cls: "vocab-review-progress" });
    const track = prog.createDiv({ cls: "vocab-review-track", attr: { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(this.queue.length), "aria-valuenow": String(this.pos) } });
    track.createDiv({ cls: "vocab-review-fill", attr: { style: `width:${(this.pos / Math.max(1, this.queue.length)) * 100}%` } });
    prog.createSpan({ cls: "vocab-num", text: `${this.pos + 1} / ${this.queue.length}` });
    const ex = this.example(cur.ref.path, cur.ref.senseId);
    const waiting = !ex && this.plugin.settings.exampleQuiz && this.plugin.examples.isPending(cur.ref.senseId);
    const card = el.createDiv({ cls: `vocab-flashcard${this.flipped ? " is-flipped" : ""}${ex ? " has-example" : ""}` });

    if (!this.flipped) {
      // ---- 1ページ目: 問題 ----
      const front = card.createDiv({ cls: "vocab-card-front" });
      if (ex) {
        this.sentence(front, ex, "vocab-quiz-sentence");
        const ask = front.createDiv({ cls: "vocab-quiz-ask" });
        ask.createSpan({ text: t("review.askMeaning") });
        ask.createSpan({ cls: "vocab-quiz-pos", text: posLabel(sense.pos) });
      } else if (waiting) {
        front.addClass("is-waiting");
        front.createDiv({ cls: "vocab-quiz-skeleton", attr: { "aria-hidden": "true" } });
        front.createDiv({ cls: "vocab-quiz-ask", text: t("review.generatingExample") });
      } else {
        front.createDiv({ cls: "vocab-card-word", text: w.word, attr: { lang: "en" } });
        front.createDiv({ cls: "vocab-card-pos", text: t("review.posPrefix", { pos: posLabel(sense.pos) }) });
        if (this.plugin.settings.showExampleOnFront && sense.example_en) front.createDiv({ cls: "vocab-card-example", text: sense.example_en });
        if (this.exampleNote) front.createDiv({ cls: "vocab-quiz-note", text: this.exampleNote });
      }
      card.createDiv({ cls: "vocab-card-hint", text: t("review.tapHint") });
      card.addEventListener("click", (e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        this.flip();
      });
    } else {
      // ---- 2ページ目: 答え ----
      const back = card.createDiv({ cls: "vocab-card-back" });
      const head = back.createDiv({ cls: "vocab-answer-head" });
      head.createSpan({ cls: "vocab-answer-word", text: w.word, attr: { lang: "en" } });
      head.createSpan({ cls: "vocab-quiz-pos", text: posLabel(sense.pos) });
      const cefr = this.plugin.cefrOf(w.word, sense.pos);
      if (cefr) {
        const band = cefr.level[0].toLowerCase();
        const badge = head.createSpan({
          cls: `vocab-cefr is-${band}${cefr.estimated ? " is-estimated" : ""}`,
          attr: {
            title: t(cefr.estimated ? "review.cefrTitleEstimated" : "review.cefrTitle", { level: cefr.level }),
          },
        });
        badge.createSpan({ cls: "vocab-cefr-level", text: cefr.level });
        if (cefr.estimated) badge.createSpan({ cls: "vocab-cefr-est", text: t("review.cefrEstimated") });
      }
      back.createDiv({ cls: "vocab-card-meaning", text: sense.meaning_ja });
      if (ex) {
        const box = back.createDiv({ cls: "vocab-answer-example" });
        this.sentence(box, ex, "vocab-answer-sentence");
        if (ex.ja) box.createDiv({ cls: "vocab-card-example-ja", text: ex.ja });
        if (ex.source === "generated" && this.plugin.canGenerateExamples()) {
          const redo = iconButton(box, "refresh-cw", t("review.regenerateExample"), "vocab-redo-example", async () => {
            redo.disabled = true;
            try {
              await this.plugin.fillExamples([cur.ref], true);
              this.render();
            } catch (e) {
              new Notice(t("review.exampleFailed", { msg: (e as Error).message }));
              redo.disabled = false;
            }
          });
        }
      } else {
        if (sense.example_en) back.createDiv({ cls: "vocab-card-example", text: sense.example_en });
        if (sense.example_ja) back.createDiv({ cls: "vocab-card-example-ja", text: sense.example_ja });
      }
      if (sense.definition_en) back.createDiv({ cls: "vocab-def", text: sense.definition_en });
      if (sense.user_note) back.createDiv({ cls: "vocab-muted", text: t("review.note", { note: sense.user_note }) });
      const others = w.senses.filter((s) => s.id !== sense.id).map((s) => s.meaning_ja);
      if (others.length) back.createDiv({ cls: "vocab-meta", text: t("review.otherMeanings", { list: others.slice(0, 4).join(t("common.altSep")) }) });
    }

    const bar = el.createDiv({ cls: "vocab-rating-bar" });
    if (!this.flipped) {
      const b = bar.createEl("button", { cls: "mod-cta vocab-show-btn" });
      b.createSpan({ text: t("review.showAnswer") });
      b.createEl("kbd", { cls: "vocab-kbd", text: "Space" });
      b.addEventListener("click", () => this.flip());
      return;
    }
    const prev = previewIntervals(this.plugin.reviews.states().get(cur.ref.cardId), this.plugin.reviews.scheduler(), new Date(), cur.ref.cardId);
    for (const r of RATINGS) {
      const ivl = formatInterval(prev[r.v], new Date());
      const b = bar.createEl("button", { cls: `vocab-rate ${r.cls}`, attr: { "aria-label": t("review.rateAria", { label: t(r.label), ivl }) } });
      b.createSpan({ cls: "vocab-rate-label", text: t(r.label) });
      b.createSpan({ cls: "vocab-rate-ivl", text: ivl });
      b.createEl("kbd", { cls: "vocab-kbd", text: String(r.v) });
      b.addEventListener("click", () => void this.rate(r.v));
    }
  }

  private flip(): void {
    this.flipped = true;
    this.render();
  }

  private async rate(v: RatingValue): Promise<void> {
    const cur = this.current();
    if (!cur) return;
    const at = new Date();
    try {
      await this.plugin.reviews.append({
        id: newId("r"),
        card: cur.ref.cardId,
        word: cur.ref.word,
        sense: cur.ref.senseId,
        rating: v,
        at: at.toISOString(),
        dev: this.plugin.deviceId,
      });
    } catch (e) {
      new Notice(t("review.saveFailed", { msg: (e as Error).message }));
      return;
    }
    this.results[v]++;
    // Again などで今日中（学習ステップ）に再出題されるカードは、1セッションに1回だけ末尾に戻す。
    // 同じ語を何度も続けて繰り返しても記憶への効果は小さく、負担だけが増えるため（残りは次回以降に FSRS が出す）
    const st = this.plugin.reviews.states().get(cur.ref.cardId);
    if (st && st.card.due.getTime() - at.getTime() < 20 * 60 * 1000 && !this.requeued.has(cur.ref.cardId)) {
      this.requeued.add(cur.ref.cardId);
      this.queue.push(cur.ref);
    }
    this.pos++;
    this.flipped = false;
    this.render();
  }

  private renderDone(): void {
    const el = this.contentEl;
    const box = el.createDiv({ cls: "vocab-review-done" });
    const total = Object.values(this.results).reduce((a, b) => a + b, 0);
    box.createEl("h3", { text: total ? t("review.doneTitle") : t("review.noCards") });
    if (total) {
      box.createDiv({ cls: "vocab-muted", text: t("review.doneSummary", { n: total }) });
      const ul = box.createEl("ul", { cls: "vocab-result" });
      for (const r of RATINGS) {
        const li = ul.createEl("li", { cls: r.cls });
        li.createSpan({ cls: "vocab-rate-label", text: t(r.label) });
        const meter = li.createSpan({ cls: "vocab-result-meter" });
        meter.createSpan({ attr: { style: `width:${(this.results[r.v] / total) * 100}%` } });
        li.createSpan({ cls: "vocab-num", text: String(this.results[r.v]) });
      }
    }
    const bar = box.createDiv({ cls: "vocab-done-actions" });
    const home = iconButton(bar, "home", t("review.toDashboard"), "mod-cta", () => void this.plugin.activateView(HOME_VIEW));
    home.createEl("kbd", { cls: "vocab-kbd", text: "Esc" });
    home.setAttr("aria-keyshortcuts", "Escape");
    iconButton(bar, "plus", t("review.addWord"), "", () => this.plugin.openAddModal());
    iconButton(bar, "refresh-cw", t("review.again"), "", () => void this.start());
  }

  private onKey(e: KeyboardEvent): void {
    if ((e.target as HTMLElement).tagName === "INPUT" || (e.target as HTMLElement).tagName === "TEXTAREA") return;
    if (!this.flipped && (e.key === " " || e.key === "Enter")) {
      e.preventDefault();
      this.flip();
    } else if (this.flipped && ["1", "2", "3", "4"].includes(e.key)) {
      e.preventDefault();
      void this.rate(Number(e.key) as RatingValue);
    }
  }
}
