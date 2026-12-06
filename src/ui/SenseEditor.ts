// 保存前の語義候補を編集するリスト。品詞ごとに代表 n 件を表示し、残りは折りたたむ。
// 既存語義との重複があれば各行に警告を出す（自動削除はしない）。

import { Sense, SenseCandidate } from "../core/types";
import { DupMatch, POS_OPTIONS, findDuplicateSenses, posLabel, representativeByPos } from "../core/senses";
import { setIcon } from "obsidian";
import { sourceBadge } from "./common";
import { t } from "../i18n";

export interface EditableCandidate extends SenseCandidate {
  key: number;
  include: boolean;
}

let keySeq = 0;

/** 日本語訳のある候補だけを、品詞ごとに先頭 perPos 件まで選択済みにする */
export function toEditable(cands: SenseCandidate[], perPos: number): EditableCandidate[] {
  const count = new Map<string, number>();
  const isAiTr = (c: SenseCandidate) => !!c.source_info?.translated_by;
  // AI訳は、その品詞に辞書（Wiktionary）の訳が1つも無いときだけ初期選択する
  const posWithDict = new Set(cands.filter((c) => c.meaning_ja.trim() && !isAiTr(c)).map((c) => c.pos));
  return cands.map((c) => {
    if (!c.meaning_ja.trim() || (isAiTr(c) && posWithDict.has(c.pos))) return { ...c, orig_meaning_ja: c.meaning_ja || undefined, key: ++keySeq, include: false };
    const n = (count.get(c.pos) ?? 0) + 1;
    count.set(c.pos, n);
    return { ...c, orig_meaning_ja: c.meaning_ja, key: ++keySeq, include: n <= perPos };
  });
}

/** 訳の無い辞書候補（英語の定義のみ）。未選択なら折りたたみ側に置く */
const isReferenceOnly = (r: EditableCandidate) => r.source !== "manual" && !r.include && !r.meaning_ja.trim();

export class SenseEditor {
  private el: HTMLElement;

  constructor(
    parent: HTMLElement,
    public rows: EditableCandidate[],
    private opts: { existing?: Sense[]; perPos: number; emptyText?: string },
  ) {
    this.el = parent.createDiv({ cls: "vocab-sense-editor" });
    this.render();
  }

  setEmptyText(text: string): void {
    this.opts.emptyText = text;
    this.render();
  }

  dupOf(r: EditableCandidate): DupMatch[] {
    if (!this.opts.existing?.length || !r.meaning_ja.trim()) return [];
    return findDuplicateSenses(this.opts.existing, r);
  }

  addManual(pos = "noun"): void {
    const lastPos = this.rows.length ? this.rows[this.rows.length - 1].pos : pos;
    this.rows.push({ key: ++keySeq, include: true, pos: lastPos, meaning_ja: "", source: "manual" });
    this.render(true);
  }

  selected(): EditableCandidate[] {
    return this.rows.filter((r) => r.include && r.meaning_ja.trim());
  }

  /** チェックされているのに訳が空の行 */
  missingMeaning(): EditableCandidate[] {
    return this.rows.filter((r) => r.include && !r.meaning_ja.trim());
  }

  render(focusLast = false): void {
    this.el.empty();
    if (!this.rows.length) {
      this.el.createDiv({ cls: "vocab-muted", text: this.opts.emptyText ?? t("editor.emptyDefault") });
      return;
    }
    let lastInput: HTMLInputElement | null = null;
    for (const g of representativeByPos(this.rows, Infinity)) {
      const box = this.el.createDiv({ cls: "vocab-posgroup" });
      box.createDiv({ cls: "vocab-pos", text: posLabel(g.pos) });
      const main = g.senses.filter((r) => !isReferenceOnly(r));
      const refs = g.senses.filter(isReferenceOnly);
      main.slice(0, this.opts.perPos).forEach((r) => (lastInput = this.renderRow(box, r) ?? lastInput));
      const more = main.slice(this.opts.perPos);
      if (more.length) {
        const det = box.createEl("details", { cls: "vocab-more" });
        const picked = more.filter((r) => r.include).length;
        det.createEl("summary", { text: picked ? t("editor.moreSensesPicked", { n: more.length, picked }) : t("editor.moreSenses", { n: more.length }) });
        if (picked) det.open = true;
        more.forEach((r) => (lastInput = this.renderRow(det, r) ?? lastInput));
      }
      if (refs.length) {
        const det = box.createEl("details", { cls: "vocab-more" });
        det.createEl("summary", { text: t("editor.englishDefs", { n: refs.length }) });
        refs.forEach((r) => (lastInput = this.renderRow(det, r) ?? lastInput));
      }
    }
    if (focusLast && lastInput) (lastInput as HTMLInputElement).focus();
  }

  private renderRow(parent: HTMLElement, r: EditableCandidate): HTMLInputElement {
    const row = parent.createDiv({ cls: `vocab-cand${r.include ? " is-included" : ""}` });
    const cb = row.createEl("input", { type: "checkbox", cls: "vocab-cand-check", attr: { "aria-label": t("editor.includeAria") } });
    cb.checked = r.include;
    cb.addEventListener("change", () => {
      r.include = cb.checked;
      row.toggleClass("is-included", r.include);
    });
    const body = row.createDiv({ cls: "vocab-cand-body" });
    const head = body.createDiv({ cls: "vocab-cand-head" });
    const input = head.createEl("input", { type: "text", cls: "vocab-cand-meaning", attr: { placeholder: t("editor.meaningPlaceholder"), "aria-label": t("editor.meaningAria") } });
    input.value = r.meaning_ja;
    sourceBadge(head, r);
    const more = row.createEl("button", { cls: "clickable-icon vocab-cand-more", attr: { "aria-label": t("editor.editDetailsAria"), "aria-expanded": "false" } });
    setIcon(more, "pencil");
    const dupEl = body.createDiv({ cls: "vocab-dup" });
    const showDup = () => {
      dupEl.empty();
      dupEl.className = "vocab-dup";
      const d = this.dupOf(r);
      if (!d.length) return;
      const strong = d.some((x) => x.level === "same");
      dupEl.addClass(strong ? "is-same" : "is-similar");
      dupEl.setText(`${strong ? t("editor.dupSame") : t("editor.dupSimilar")}: ${d.map((x) => `${t("common.quoted", { text: x.sense.meaning_ja })}(${x.reason})`).join(t("common.listSep"))}`);
    };
    input.addEventListener("input", () => {
      r.meaning_ja = input.value;
      if (input.value.trim() && !r.include) {
        r.include = true;
        cb.checked = true;
        row.addClass("is-included");
      }
    });
    input.addEventListener("change", showDup);
    showDup();

    if (r.definition_en) body.createDiv({ cls: "vocab-def", text: r.definition_en });
    if (r.example_en) body.createDiv({ cls: "vocab-example", text: r.example_en + (r.example_ja ? ` — ${r.example_ja}` : "") });

    const det = body.createDiv({ cls: "vocab-cand-detail" });
    const setOpen = (open: boolean) => {
      det.toggleClass("is-open", open);
      more.setAttr("aria-expanded", String(open));
      more.toggleClass("is-active", open);
    };
    setOpen(r.source === "manual" && !r.meaning_ja);
    more.addEventListener("click", () => setOpen(!det.hasClass("is-open")));
    const grid = det.createDiv({ cls: "vocab-form" });
    const posSel = this.field(grid, t("editor.fieldPos")).createEl("select", { cls: "dropdown" });
    const opts = POS_OPTIONS.includes(r.pos) ? POS_OPTIONS : [r.pos, ...POS_OPTIONS];
    for (const p of opts) posSel.createEl("option", { value: p, text: posLabel(p) });
    posSel.value = r.pos;
    posSel.addEventListener("change", () => {
      r.pos = posSel.value;
      this.render();
    });
    this.textField(grid, t("editor.fieldDefinition"), r.definition_en, (v) => (r.definition_en = v));
    this.textField(grid, t("editor.fieldExample"), r.example_en, (v) => (r.example_en = v));
    this.textField(grid, t("editor.fieldExampleTr"), r.example_ja, (v) => (r.example_ja = v));
    this.textField(grid, t("editor.fieldNote"), r.user_note, (v) => (r.user_note = v));
    if (r.source === "manual") {
      const del = det.createEl("button", { cls: "vocab-btn mod-warning", text: t("editor.deleteRow") });
      del.addEventListener("click", () => {
        this.rows = this.rows.filter((x) => x !== r);
        this.render();
      });
    }
    return input;
  }

  private field(parent: HTMLElement, label: string): HTMLElement {
    const f = parent.createDiv({ cls: "vocab-field" });
    f.createEl("label", { text: label });
    return f;
  }

  private textField(parent: HTMLElement, label: string, value: string | undefined, set: (v: string) => void): void {
    const ta = this.field(parent, label).createEl("textarea", { attr: { rows: "1" } });
    ta.value = value ?? "";
    ta.addEventListener("input", () => set(ta.value));
  }
}
