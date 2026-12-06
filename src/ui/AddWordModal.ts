// 単語登録画面。入力 → 候補選択 → 登録済みなら既存情報を強調表示（追記導線）／未登録なら辞書（Wiktionary・Free Dictionary API）で取得して編集・保存。

import { App, Modal, Notice } from "obsidian";
import type VocabPlugin from "../main";
import { DuplicateWordError } from "../errors";
import { SuggestInput } from "./SuggestInput";
import { EditableCandidate, SenseEditor, toEditable } from "./SenseEditor";
import { ConfirmModal, fmtDate, iconButton, playAudio, renderWordSummary } from "./common";
import { isValidWordInput, normalizeWord } from "../core/normalize";
import { findRelated } from "../core/inflect";
import { diffRefetch, findDuplicateSenses } from "../core/senses";
import { LookupResult, lookupWord } from "../services/lookup";
import { IndexedWord } from "../services/vocabIndex";
import { WordContext } from "../core/types";
import { t } from "../i18n";

export interface AddWordPrefill {
  word?: string;
  contextSentence?: string;
  contextTranslation?: string;
  contextNote?: string;
  categories?: string[];
  rows?: EditableCandidate[];
}

type ContextDraft = Omit<WordContext, "id" | "registered_at">;

export class AddWordModal extends Modal {
  private suggest!: SuggestInput;
  private statusEl!: HTMLElement;
  private bodyEl!: HTMLElement;
  private footerEl!: HTMLElement;
  private word = "";
  private editor: SenseEditor | null = null;
  private ctx: ContextDraft = { sentence: "" };
  private categories: string[] = [];
  private lookup: LookupResult | null = null;
  private saved = false;
  private busy = false;
  private loadSeq = 0;

  constructor(
    app: App,
    private plugin: VocabPlugin,
    private prefill?: AddWordPrefill,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vocab-modal", "vocab-add-modal");
    this.titleEl.setText(t("add.title"));
    const top = this.contentEl.createDiv({ cls: "vocab-add-top" });
    this.suggest = new SuggestInput(top, this.plugin, (w) => this.select(w));
    iconButton(top, "search", t("add.lookUp"), "mod-cta", () => {
      if (this.suggest.value.trim()) {
        this.suggest.close();
        this.select(this.suggest.value);
      }
    });
    this.statusEl = this.contentEl.createDiv({ cls: "vocab-status" });
    this.bodyEl = this.contentEl.createDiv({ cls: "vocab-add-body" });
    this.footerEl = this.contentEl.createDiv({ cls: "vocab-actions vocab-sticky" });

    const p = this.prefill;
    if (p) {
      this.ctx = { sentence: p.contextSentence ?? "", translation: p.contextTranslation, note: p.contextNote };
      this.categories = p.categories ?? [];
    }
    if (p?.word) {
      this.suggest.value = p.word;
      this.select(p.word, p.rows);
    } else {
      this.renderIdle();
      this.suggest.focus();
    }
  }

  onClose(): void {
    if (!this.saved && this.word) {
      this.plugin.draft = {
        word: this.word,
        contextSentence: this.ctx.sentence,
        contextTranslation: this.ctx.translation,
        contextNote: this.ctx.note,
        categories: this.categories,
        rows: this.editor?.rows,
      };
    }
    this.contentEl.empty();
  }

  private setStatus(msgs: string[], kind: "info" | "warn" | "loading" = "info"): void {
    this.statusEl.empty();
    this.statusEl.className = `vocab-status is-${kind}`;
    for (const m of msgs) this.statusEl.createDiv({ text: m });
  }

  private clearBody(): void {
    this.bodyEl.empty();
    this.footerEl.empty();
    this.editor = null;
  }

  private renderIdle(): void {
    this.clearBody();
    this.setStatus([]);
    this.bodyEl.createDiv({ cls: "vocab-muted", text: t("add.idleHint") });
    const d = this.plugin.draft;
    if (d?.word && !this.prefill) {
      const box = this.bodyEl.createDiv({ cls: "vocab-callout" });
      box.createSpan({ text: t("add.draftLeft", { word: d.word }) });
      iconButton(box, "history", t("add.restore"), "", () => {
        this.plugin.draft = null;
        this.prefill = d;
        this.ctx = { sentence: d.contextSentence ?? "", translation: d.contextTranslation, note: d.contextNote };
        this.categories = d.categories ?? [];
        this.suggest.value = d.word!;
        this.select(d.word!, d.rows);
      });
    }
    this.footerEl.createEl("button", { text: t("add.close") }).addEventListener("click", () => this.close());
  }

  /** 単語が確定したときの分岐 */
  private select(raw: string, restoredRows?: EditableCandidate[]): void {
    const word = normalizeWord(raw);
    if (!isValidWordInput(word)) {
      this.setStatus([t("add.invalidWord")], "warn");
      return;
    }
    this.word = word;
    this.loadSeq++;
    const existing = this.plugin.index.get(word);
    if (existing.length) this.renderExisting(existing);
    else void this.renderNew(word, restoredRows);
  }

  private renderRelated(parent: HTMLElement, word: string): void {
    const rel = findRelated(word, this.plugin.index.formsMap());
    if (!rel.length) return;
    const box = parent.createDiv({ cls: "vocab-related" });
    box.createDiv({ cls: "vocab-pos", text: t("add.related") });
    for (const r of rel) {
      const chip = box.createEl("button", { cls: "vocab-chip is-registered" });
      chip.createSpan({ text: r.word });
      chip.createSpan({ cls: "vocab-muted", text: ` ${r.reason}` });
      chip.addEventListener("click", () => {
        this.suggest.value = r.word;
        this.select(r.word);
      });
    }
  }

  // ---- 登録済み ----

  private renderExisting(entries: IndexedWord[]): void {
    this.clearBody();
    this.setStatus([]);
    const entry = entries[0];
    const d = entry.data;
    const box = this.bodyEl.createDiv({ cls: "vocab-existing" });
    const head = box.createDiv({ cls: "vocab-existing-head" });
    head.createSpan({ cls: "vocab-existing-word", text: d.word });
    head.createSpan({ text: t("add.alreadySaved") });
    if (entries.length > 1) {
      box.createDiv({
        cls: "vocab-dup is-same",
        text: t("add.duplicateNotes", { n: entries.length, paths: entries.map((e) => e.path).join(", ") }),
      });
    }
    const meta = box.createDiv({ cls: "vocab-meta" });
    meta.setText([d.pronunciation, t("add.savedOn", { date: fmtDate(d.created_at) }), d.categories.length ? t("add.categoriesMeta", { list: d.categories.join(", ") }) : ""].filter((x) => x).join(t("common.metaSep")));
    box.createDiv({ cls: "vocab-pos", text: t("add.savedMeanings") });
    renderWordSummary(box, d, { maxPerPos: 3 });
    if (d.note) box.createDiv({ cls: "vocab-muted", text: t("add.noteMeta", { note: d.note }) });
    this.renderRelated(this.bodyEl, this.word);

    const f = this.footerEl;
    f.addClass("vocab-actions-grid");
    iconButton(f, "file-text", t("add.openNote"), "", () => {
      this.saved = true;
      this.close();
      void this.plugin.openWord(entry.path);
    });
    iconButton(f, "plus", t("add.addMeanings"), "mod-cta", () => void this.renderAddSenses(entry));
    iconButton(f, "quote", t("add.addContextOnly"), "", () => this.renderAddContext(entry));
    iconButton(f, "x", t("add.cancel"), "", () => {
      this.saved = true;
      this.close();
    });
  }

  private async renderAddSenses(entry: IndexedWord): Promise<void> {
    const seq = ++this.loadSeq;
    this.clearBody();
    const d = entry.data;
    const box = this.bodyEl.createDiv({ cls: "vocab-existing is-compact" });
    box.createDiv({ cls: "vocab-existing-head", text: t("add.savedMeaningsOf", { word: d.word }) });
    renderWordSummary(box, d, { maxPerPos: 10, showContexts: false, showExamples: false });

    this.bodyEl.createDiv({ cls: "vocab-pos", text: t("add.pickMeanings") });
    const edHost = this.bodyEl.createDiv();
    this.setStatus([t("add.fetchingCandidates")], "loading");
    this.editor = new SenseEditor(edHost, [], { existing: d.senses, perPos: this.plugin.settings.defaultCheckedPerPos, emptyText: t("add.fetching") });
    this.renderEditorTools(this.bodyEl);
    this.renderContextForm(this.bodyEl, true);
    this.renderSaveBar(async () => this.saveAddSenses(entry));

    const res = await lookupWord(this.plugin.http, d.word, this.plugin.lookupOptions());
    if (seq !== this.loadSeq || !this.editor) return;
    const diff = diffRefetch(d, res.candidates);
    const fresh = toEditable(diff.added, 0);
    const manual = this.editor.rows.filter((r) => r.source === "manual");
    this.editor.rows = [...fresh, ...manual];
    this.editor.setEmptyText(t("add.noNewCandidates"));
    const msgs = [...res.warnings];
    if (diff.unchanged) msgs.push(t("add.excludedSaved", { n: diff.unchanged }));
    if (!fresh.length && res.dictionaryFound) msgs.push(t("add.noUnsavedSenses"));
    this.setStatus(msgs, res.warnings.length ? "warn" : "info");
  }

  private async saveAddSenses(entry: IndexedWord): Promise<void> {
    if (!this.editor) return;
    const missing = this.editor.missingMeaning();
    if (missing.length) {
      new Notice(t("add.missingMeaningUncheck", { n: missing.length }));
      return;
    }
    const sel = this.editor.selected();
    if (!sel.length && !this.ctx.sentence.trim()) {
      new Notice(t("add.selectOrEnter"));
      return;
    }
    const latest = this.plugin.index.getByPath(entry.path)?.data ?? entry.data;
    const dups = sel.map((c) => ({ c, d: findDuplicateSenses(latest.senses, c) })).filter((x) => x.d.length);
    if (dups.length) {
      const ok = await ConfirmModal.ask(
        this.app,
        t("add.similarTitle"),
        (el) => {
          el.createDiv({ text: t("add.similarBody") });
          const ul = el.createEl("ul");
          for (const x of dups) ul.createEl("li", { text: `${t("common.quoted", { text: x.c.meaning_ja })} ↔ ${x.d.map((m) => `${t("common.quoted", { text: m.sense.meaning_ja })}(${m.reason})`).join(t("common.listSep"))}` });
        },
        t("add.addAnyway"),
      );
      if (!ok) return;
    }
    await this.guard(async () => {
      if (sel.length) await this.plugin.addSenses(entry.path, sel.map(stripEditable));
      if (this.ctx.sentence.trim() || this.categories.length) await this.plugin.addContext(entry.path, this.ctx, this.categories);
      new Notice(t("add.addedSenses", { word: entry.data.word, n: sel.length }));
      this.finish(entry.path);
    });
  }

  private renderAddContext(entry: IndexedWord): void {
    this.loadSeq++;
    this.clearBody();
    this.setStatus([]);
    this.bodyEl.createDiv({ cls: "vocab-existing-head", text: t("add.addContextTitle", { word: entry.data.word }) });
    this.renderContextForm(this.bodyEl, false);
    this.renderSaveBar(async () => {
      if (!this.ctx.sentence.trim()) {
        new Notice(t("add.enterSentence"));
        return;
      }
      await this.guard(async () => {
        await this.plugin.addContext(entry.path, this.ctx, this.categories);
        new Notice(t("add.contextAdded"));
        this.finish(entry.path);
      });
    });
  }

  // ---- 未登録 ----

  private async renderNew(word: string, restoredRows?: EditableCandidate[]): Promise<void> {
    const seq = this.loadSeq;
    this.clearBody();
    const head = this.bodyEl.createDiv({ cls: "vocab-new-head" });
    const wordEl = head.createSpan({ cls: "vocab-new-word", text: word });
    head.createSpan({ cls: "vocab-badge vocab-unreg", text: t("add.badgeNew") });
    const pronEl = head.createSpan({ cls: "vocab-muted" });
    this.renderRelated(this.bodyEl, word);

    const edHost = this.bodyEl.createDiv();
    this.editor = new SenseEditor(edHost, restoredRows ?? [], { perPos: this.plugin.settings.defaultCheckedPerPos, emptyText: t("add.fetchingNew") });
    this.renderEditorTools(this.bodyEl);
    this.renderCategoryPicker(this.bodyEl);
    this.renderContextForm(this.bodyEl, true);
    this.renderSaveBar(async () => this.saveNew());

    if (restoredRows?.length) {
      this.setStatus([t("add.restored")], "info");
      return;
    }
    this.setStatus([t("add.fetchingInfo")], "loading");
    const res = await lookupWord(this.plugin.http, word, this.plugin.lookupOptions());
    if (seq !== this.loadSeq || !this.editor) return;
    if (res.variantOf && res.word !== word) {
      // 表記ゆれで見つかった語がすでに登録済みなら、既存ノートの表示に切り替える
      const ex = this.plugin.index.get(normalizeWord(res.word));
      this.word = normalizeWord(res.word);
      this.suggest.value = this.word;
      if (ex.length) {
        this.renderExisting(ex);
        this.setStatus([t("add.variantSaved", { input: word, word: res.word })], "info");
        return;
      }
      wordEl.setText(this.word);
    }
    this.lookup = res;
    if (res.pronunciation) pronEl.setText(` ${res.pronunciation}`);
    if (res.audio) iconButton(head, "volume-2", "", "vocab-icon-only", () => playAudio(res.audio!));
    const manual = this.editor.rows.filter((r) => r.source === "manual");
    this.editor.rows = [...toEditable(res.candidates, this.plugin.settings.defaultCheckedPerPos), ...manual];
    if (!this.editor.rows.length) this.editor.addManual();
    else this.editor.render();
    const msgs = [...res.warnings];
    this.setStatus(msgs.length ? msgs : [t("add.reviewAndSave")], msgs.length ? "warn" : "info");
  }

  private async saveNew(): Promise<void> {
    if (!this.editor) return;
    const missing = this.editor.missingMeaning();
    if (missing.length) {
      new Notice(t("add.missingMeaningFill", { n: missing.length }));
      return;
    }
    const sel = this.editor.selected();
    if (!sel.length) {
      new Notice(t("add.selectAtLeastOne"));
      return;
    }
    await this.guard(async () => {
      try {
        const path = await this.plugin.createWord({
          word: this.word,
          pronunciation: this.lookup?.pronunciation,
          audio: this.lookup?.audio,
          categories: this.categories,
          senses: sel.map(stripEditable),
          context: this.ctx,
          apiFetched: !!this.lookup?.dictionaryFound,
        });
        new Notice(t("add.created", { word: this.word, n: sel.length }));
        this.finish(path);
      } catch (e) {
        if (e instanceof DuplicateWordError) {
          new Notice(t("add.dupBeforeSave"));
          this.renderExisting(this.plugin.index.get(this.word));
          return;
        }
        throw e;
      }
    });
  }

  // ---- 共通部品 ----

  private renderEditorTools(parent: HTMLElement): HTMLElement {
    const tools = parent.createDiv({ cls: "vocab-tools" });
    iconButton(tools, "plus", t("add.addManual"), "", () => this.editor?.addManual());
    return tools;
  }

  private renderCategoryPicker(parent: HTMLElement): void {
    const cats = [...new Set([...this.plugin.settings.categories, ...this.categories])];
    if (!cats.length) return;
    const box = parent.createDiv({ cls: "vocab-cats" });
    box.createSpan({ cls: "vocab-muted", text: t("add.categoriesLabel") });
    for (const c of cats) {
      const chip = box.createEl("button", { cls: `vocab-chip${this.categories.includes(c) ? " is-on" : ""}`, text: c });
      chip.addEventListener("click", () => {
        if (this.categories.includes(c)) this.categories = this.categories.filter((x) => x !== c);
        else this.categories.push(c);
        chip.toggleClass("is-on", this.categories.includes(c));
      });
    }
  }

  private renderContextForm(parent: HTMLElement, collapsible: boolean): void {
    const wrap = collapsible ? parent.createEl("details", { cls: "vocab-context-form" }) : parent.createDiv({ cls: "vocab-context-form" });
    if (collapsible) {
      (wrap as HTMLDetailsElement).createEl("summary", { text: t("add.contextSummary") });
      if (this.ctx.sentence) (wrap as HTMLDetailsElement).open = true;
    }
    const grid = wrap.createDiv({ cls: "vocab-form" });
    const ta = (label: string, key: "sentence" | "translation" | "note", ph: string) => {
      const f = grid.createDiv({ cls: "vocab-field" });
      f.createEl("label", { text: label });
      const area = f.createEl("textarea", { attr: { rows: key === "sentence" ? "2" : "1", placeholder: ph } });
      area.value = this.ctx[key] ?? "";
      area.addEventListener("input", () => (this.ctx[key] = area.value));
    };
    ta(t("add.contextSentence"), "sentence", "They conducted an experiment.");
    ta(t("add.contextTranslation"), "translation", "彼らは実験を行った。");
    ta(t("add.contextNote"), "note", t("add.contextNotePlaceholder"));
    if (!collapsible) this.renderCategoryPicker(grid);
  }

  private renderSaveBar(onSave: () => Promise<void>): void {
    this.footerEl.empty();
    this.footerEl.removeClass("vocab-actions-grid");
    this.footerEl.createEl("button", { text: t("add.back") }).addEventListener("click", () => {
      const ex = this.plugin.index.get(this.word);
      if (ex.length) this.renderExisting(ex);
      else {
        this.word = "";
        this.renderIdle();
        this.suggest.focus();
      }
    });
    const save = this.footerEl.createEl("button", { cls: "mod-cta", text: t("add.save") });
    save.addEventListener("click", () => void onSave());
  }

  private async guard(fn: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await fn();
    } catch (e) {
      console.error("vocab-srs", e);
      new Notice(t("add.saveFailed", { error: (e as Error).message }), 8000);
    } finally {
      this.busy = false;
    }
  }

  private finish(path: string): void {
    this.saved = true;
    this.plugin.draft = null;
    this.close();
    void this.plugin.openWord(path);
  }
}

function stripEditable(r: EditableCandidate) {
  const { key: _k, include: _i, ...rest } = r;
  return rest;
}
