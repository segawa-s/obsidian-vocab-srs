// 入力補完つきの単語入力欄。ローカル候補は即時、オンライン候補はデバウンスして取得し、
// 古い応答は破棄する（入力を妨げない・過剰なリクエストをしない）。

import { debounce } from "obsidian";
import type VocabPlugin from "../main";
import { Suggestion, fetchRemoteSuggestions, mergeSuggestions } from "../core/suggest";
import { ApiError } from "../core/http";
import { normalizeWord } from "../core/normalize";
import { posShort } from "../core/senses";
import { t } from "../i18n";

const MIN_CHARS = 2;
const MAX_ITEMS = 8;
const remoteCache = new Map<string, string[]>();
/** Datamuse がキーを要求したら、Obsidian を再起動するまでオンライン候補を止める（入力のたびに失敗する通信を避ける） */
let remoteBlocked = false;

export class SuggestInput {
  inputEl: HTMLInputElement;
  private listEl: HTMLElement;
  private items: Suggestion[] = [];
  private active = -1;
  private seq = 0;
  private remoteFor = "";
  private remote: string[] = [];
  private requestRemote: (q: string, seq: number) => void;

  constructor(
    parent: HTMLElement,
    private plugin: VocabPlugin,
    private onSelect: (word: string) => void,
    placeholder = t("editor.suggestPlaceholder"),
  ) {
    const wrap = parent.createDiv({ cls: "vocab-suggest" });
    this.inputEl = wrap.createEl("input", {
      type: "text",
      cls: "vocab-input",
      attr: { placeholder, autocapitalize: "off", autocorrect: "off", autocomplete: "off", spellcheck: "false", enterkeyhint: "search" },
    });
    this.listEl = wrap.createDiv({ cls: "vocab-suggest-list", attr: { role: "listbox" } });
    this.listEl.hide();

    this.requestRemote = debounce(
      async (q: string, seq: number) => {
        if (remoteBlocked) return;
        try {
          let words = remoteCache.get(q);
          if (!words) {
            words = await fetchRemoteSuggestions(this.plugin.http, q, 10, this.plugin.getDatamuseKey());
            remoteCache.set(q, words);
          }
          if (seq !== this.seq) return;
          this.remoteFor = q;
          this.remote = words;
          void this.refresh(false);
        } catch (e) {
          // オフライン時はローカル候補のみ。キーが必要と言われたら以後は呼ばない
          if (e instanceof ApiError && e.kind === "no_key") remoteBlocked = true;
        }
      },
      300,
      true,
    );

    this.inputEl.addEventListener("input", () => void this.refresh(true));
    this.inputEl.addEventListener("keydown", (e) => this.onKey(e));
    this.inputEl.addEventListener("blur", () => window.setTimeout(() => this.listEl.hide(), 200));
    this.inputEl.addEventListener("focus", () => {
      if (this.items.length) this.listEl.show();
    });
  }

  get value(): string {
    return this.inputEl.value;
  }

  set value(v: string) {
    this.inputEl.value = v;
  }

  /** 入力欄からフォーカスを外す（スマホではキーボードが閉じる） */
  blur(): void {
    this.inputEl.blur();
  }

  focus(): void {
    window.setTimeout(() => this.inputEl.focus(), 50);
  }

  private async refresh(userTyped: boolean): Promise<void> {
    const q = normalizeWord(this.inputEl.value);
    if (userTyped) this.seq++;
    if (q.length < MIN_CHARS) {
      this.items = [];
      this.render();
      return;
    }
    const wl = await this.plugin.wordlist();
    const remote = this.remoteFor && q.startsWith(this.remoteFor) ? this.remote : [];
    this.items = mergeSuggestions(q, this.plugin.index.normalizedWords(), wl.prefix(q, MAX_ITEMS), remote, MAX_ITEMS);
    this.active = -1;
    this.render();
    const online = typeof navigator === "undefined" || navigator.onLine !== false;
    if (userTyped && this.plugin.settings.onlineSuggest && online && /^[a-z]/.test(q)) this.requestRemote(q, this.seq);
  }

  private render(): void {
    this.listEl.empty();
    if (!this.items.length) {
      const q = normalizeWord(this.inputEl.value);
      if (q.length >= MIN_CHARS && activeDocument.activeElement === this.inputEl) {
        this.listEl.createDiv({ cls: "vocab-suggest-empty", text: t("editor.suggestEmpty") });
        this.listEl.show();
      } else this.listEl.hide();
      return;
    }
    this.items.forEach((s, i) => {
      const row = this.listEl.createDiv({ cls: `vocab-suggest-item${s.registered ? " is-registered" : ""}${i === this.active ? " is-active" : ""}`, attr: { role: "option" } });
      row.createSpan({ cls: "vocab-suggest-word", text: s.word });
      row.createSpan({ cls: `vocab-badge ${s.registered ? "vocab-reg" : "vocab-unreg"}`, text: s.registered ? t("editor.registered") : t("editor.unregistered") });
      if (s.registered) {
        const w = this.plugin.index.get(s.word)[0];
        if (w) {
          const prev = w.data.senses
            .slice(0, 2)
            .map((x) => `${posShort(x.pos)}: ${x.meaning_ja}`)
            .join(t("common.altSep"));
          row.createDiv({ cls: "vocab-suggest-preview", text: prev });
        }
      }
      // mousedown で選択すると blur より先に処理できる（iPhoneのタップも mousedown を発火）
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.choose(i);
      });
    });
    this.listEl.show();
  }

  private choose(i: number): void {
    const s = this.items[i];
    if (!s) return;
    this.inputEl.value = s.word;
    this.close();
    this.onSelect(s.word);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" && this.items.length) {
      e.preventDefault();
      this.active = (this.active + 1) % this.items.length;
      this.render();
    } else if (e.key === "ArrowUp" && this.items.length) {
      e.preventDefault();
      this.active = (this.active - 1 + this.items.length) % this.items.length;
      this.render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (this.active >= 0) this.choose(this.active);
      else if (this.inputEl.value.trim()) {
        this.close();
        this.onSelect(normalizeWord(this.inputEl.value));
      }
    } else if (e.key === "Escape" && this.listEl.isShown()) {
      e.stopPropagation();
      this.close();
    }
  }

  close(): void {
    this.seq++;
    this.items = [];
    this.listEl.empty();
    this.listEl.hide();
  }
}
