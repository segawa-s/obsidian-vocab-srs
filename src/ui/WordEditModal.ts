// 単語の詳細編集。全品詞・全語義・例文・文脈・メモ・カード状態を確認・編集できる。

import { App, Modal, Notice } from "obsidian";
import type VocabPlugin from "../main";
import { WordData, Sense } from "../core/types";
import { POS_OPTIONS, diffRefetch, posLabel } from "../core/senses";
import { WordEdits, applyEdits, emptyEdits } from "../core/edits";
import { MASTERY_LABEL, masteryOf } from "../core/srs";
import { nowIso } from "../core/ids";
import { ConfirmModal, fmtDate, iconButton, sourceBadge } from "./common";
import { lookupWord } from "../services/lookup";
import { SenseEditor, toEditable } from "./SenseEditor";
import { t } from "../i18n";

export class WordEditModal extends Modal {
  private edits: WordEdits = emptyEdits();
  private data!: WordData;
  private newEditor!: SenseEditor;

  constructor(
    app: App,
    private plugin: VocabPlugin,
    private path: string,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vocab-modal", "vocab-edit-modal");
    const w = this.plugin.index.getByPath(this.path);
    if (!w) {
      this.contentEl.setText(t("edit.loadFailed"));
      return;
    }
    this.data = w.data;
    this.titleEl.setText(t("edit.title", { word: w.data.word }));
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const el = this.contentEl;
    el.empty();
    const d = this.data;

    const basic = el.createDiv({ cls: "vocab-form" });
    this.input(basic, t("edit.pronunciation"), d.pronunciation, (v) => (this.edits.pronunciation = v));
    this.input(basic, t("edit.wordNote"), d.note, (v) => (this.edits.note = v), true);
    const cats = [...new Set([...this.plugin.settings.categories, ...d.categories])];
    const current = new Set(this.edits.categories ?? d.categories);
    const catBox = basic.createDiv({ cls: "vocab-cats" });
    catBox.createSpan({ cls: "vocab-muted", text: t("edit.categoriesLabel") });
    for (const c of cats) {
      const chip = catBox.createEl("button", { cls: `vocab-chip${current.has(c) ? " is-on" : ""}`, text: c });
      chip.addEventListener("click", () => {
        if (current.has(c)) current.delete(c);
        else current.add(c);
        this.edits.categories = [...current];
        chip.toggleClass("is-on", current.has(c));
      });
    }

    el.createEl("h4", { text: t("edit.senses") });
    const states = this.plugin.reviews.states();
    for (const s of d.senses) this.renderSense(el, s, states);

    el.createEl("h4", { text: t("edit.addMeaning") });
    this.newEditor = new SenseEditor(el.createDiv(), [], { existing: d.senses, perPos: 50, emptyText: t("edit.addEmpty") });
    const tools = el.createDiv({ cls: "vocab-tools" });
    iconButton(tools, "plus", t("edit.addManual"), "", () => this.newEditor.addManual());
    iconButton(tools, "refresh-cw", t("edit.refetch"), "", () => void this.refetch());

    el.createEl("h4", { text: t("edit.contexts") });
    if (!d.contexts.length) el.createDiv({ cls: "vocab-muted", text: t("edit.none") });
    for (const c of d.contexts) {
      const box = el.createDiv({ cls: "vocab-edit-sense" });
      const patch = () => this.edits.contextPatches.get(c.id) ?? {};
      const set = (k: "sentence" | "translation" | "note" | "category", v: string) => this.edits.contextPatches.set(c.id, { ...patch(), [k]: v });
      const g = box.createDiv({ cls: "vocab-form" });
      this.input(g, t("edit.sentence"), c.sentence, (v) => set("sentence", v), true);
      this.input(g, t("edit.translation"), c.translation, (v) => set("translation", v));
      this.input(g, t("edit.note"), c.note, (v) => set("note", v));
      box.createDiv({ cls: "vocab-meta", text: t("edit.registered", { date: fmtDate(c.registered_at) }) });
      iconButton(box, "trash", t("edit.deleteContext"), "mod-warning", () => {
        this.edits.deletedContexts.add(c.id);
        box.addClass("is-deleted");
      });
    }

    const bar = el.createDiv({ cls: "vocab-actions vocab-sticky" });
    bar.createEl("button", { text: t("edit.cancel") }).addEventListener("click", () => this.close());
    bar.createEl("button", { cls: "mod-cta", text: t("edit.save") }).addEventListener("click", () => void this.save());
  }

  private renderSense(parent: HTMLElement, s: Sense, states: ReturnType<VocabPlugin["reviews"]["states"]>): void {
    const box = parent.createDiv({ cls: "vocab-edit-sense" });
    const head = box.createDiv({ cls: "vocab-cand-head" });
    head.createSpan({ cls: "vocab-pos", text: posLabel(s.pos) });
    sourceBadge(head, s);
    const st = states.get(s.card_id);
    head.createSpan({
      cls: "vocab-meta",
      text: st ? t("edit.cardStatus", { mastery: MASTERY_LABEL[masteryOf(st)], reviews: st.reviews, due: fmtDate(st.card.due.toISOString()) }) : t("edit.notStudied"),
    });
    const patch = () => this.edits.sensePatches.get(s.id) ?? {};
    const set = (k: string, v: unknown) => this.edits.sensePatches.set(s.id, { ...patch(), [k]: v });
    const g = box.createDiv({ cls: "vocab-form" });
    const f = g.createDiv({ cls: "vocab-field" });
    f.createEl("label", { text: t("edit.pos") });
    const sel = f.createEl("select", { cls: "dropdown" });
    for (const p of POS_OPTIONS.includes(s.pos) ? POS_OPTIONS : [s.pos, ...POS_OPTIONS]) sel.createEl("option", { value: p, text: posLabel(p) });
    sel.value = s.pos;
    sel.addEventListener("change", () => set("pos", sel.value));
    this.input(g, t("edit.meaningJa"), s.meaning_ja, (v) => set("meaning_ja", v));
    this.input(g, t("edit.definitionEn"), s.definition_en, (v) => set("definition_en", v), true);
    this.input(g, t("edit.exampleEn"), s.example_en, (v) => set("example_en", v), true);
    this.input(g, t("edit.exampleJa"), s.example_ja, (v) => set("example_ja", v), true);
    this.input(g, t("edit.note"), s.user_note, (v) => set("user_note", v), true);
    if (s.source_info?.provider) box.createDiv({ cls: "vocab-meta", text: t("edit.source", { provider: s.source_info.provider }) + (s.source_info.translated_by ? t("edit.translatedBy", { by: s.source_info.translated_by }) : "") });
    const row = box.createDiv({ cls: "vocab-tools" });
    const lab = row.createEl("label", { cls: "vocab-toggle" });
    const cb = lab.createEl("input", { type: "checkbox" });
    cb.checked = !!s.suspended;
    lab.appendText(" " + t("edit.suspend"));
    cb.addEventListener("change", () => set("suspended", cb.checked));
    iconButton(row, "trash", t("edit.deleteMeaning"), "mod-warning", async () => {
      const ok = await ConfirmModal.ask(
        this.app,
        t("edit.deleteMeaningTitle"),
        (el) => el.createDiv({ text: t("edit.deleteMeaningBody", { meaning: s.meaning_ja }) }),
        t("edit.delete"),
      );
      if (ok) {
        this.edits.deletedSenses.add(s.id);
        box.addClass("is-deleted");
      }
    });
  }

  private input(parent: HTMLElement, label: string, value: string | undefined, set: (v: string) => void, multiline = false): void {
    const f = parent.createDiv({ cls: "vocab-field" });
    f.createEl("label", { text: label });
    const el = multiline ? f.createEl("textarea", { attr: { rows: "1" } }) : f.createEl("input", { type: "text" });
    el.value = value ?? "";
    el.addEventListener("input", () => set(el.value));
  }

  private async refetch(): Promise<void> {
    const notice = new Notice(t("edit.refetching"), 0);
    try {
      const res = await lookupWord(this.plugin.http, this.data.word, this.plugin.lookupOptions(), false);
      notice.hide();
      if (!res.dictionaryFound && !res.japaneseFound) {
        new Notice(res.warnings.join("\n") || t("edit.refetchNothing"));
        return;
      }
      const diff = diffRefetch(this.data, res.candidates);
      const pending = this.newEditor.rows.map((r) => (r.definition_en ?? "").toLowerCase());
      const added = diff.added.filter((c) => !pending.includes((c.definition_en ?? "").toLowerCase()));
      await ConfirmModal.ask(
        this.app,
        t("edit.refetchResult"),
        (el) => {
          el.createDiv({ text: t("edit.refetchCounts", { added: added.length, unchanged: diff.unchanged }) });
          el.createDiv({ cls: "vocab-muted", text: t("edit.refetchHint", { n: diff.protectedCount }) });
          if (res.warnings.length) el.createDiv({ cls: "vocab-dup is-similar", text: res.warnings.join(" / ") });
        },
        t("edit.ok"),
        t("edit.close"),
      );
      if (added.length) {
        this.newEditor.rows.push(...toEditable(added, 0));
        this.newEditor.render();
      }
    } catch (e) {
      notice.hide();
      new Notice(t("edit.refetchFailed", { error: (e as Error).message }));
    }
  }

  private async save(): Promise<void> {
    const missing = this.newEditor.missingMeaning();
    if (missing.length) {
      new Notice(t("edit.missingMeaning", { n: missing.length }));
      return;
    }
    const emptied = [...this.edits.sensePatches.entries()].filter(([id, p]) => p.meaning_ja !== undefined && !p.meaning_ja.trim() && !this.edits.deletedSenses.has(id));
    if (emptied.length) {
      new Notice(t("edit.emptyMeaning"));
      return;
    }
    this.edits.newSenses = this.newEditor.selected().map(({ key: _k, include: _i, ...c }) => c);
    try {
      await this.plugin.updateWord(this.path, (d) => applyEdits(d, this.edits, nowIso()));
      new Notice(t("edit.saved"));
      this.close();
    } catch (e) {
      new Notice(t("edit.saveFailed", { error: (e as Error).message }), 8000);
    }
  }
}
