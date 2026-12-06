// 単語ノートのインメモリ索引。起動時に Words フォルダを読み、以降はファイル変更イベントで差分更新する。

import { App, Events, TAbstractFile, TFile, normalizePath } from "obsidian";
import { extractData } from "../core/noteFormat";
import { WordData } from "../core/types";

export interface IndexedWord {
  path: string;
  data: WordData;
}

export interface BrokenNote {
  path: string;
  error: string;
}

export class VocabIndex extends Events {
  private byPath = new Map<string, IndexedWord>();
  private byNorm = new Map<string, string[]>();
  broken = new Map<string, BrokenNote>();
  ready = false;

  constructor(
    private app: App,
    private getFolder: () => string,
  ) {
    super();
  }

  wordsFolder(): string {
    return normalizePath(`${this.getFolder()}/Words`);
  }

  isWordFile(f: TAbstractFile): f is TFile {
    return f instanceof TFile && f.extension === "md" && f.path.startsWith(this.wordsFolder() + "/");
  }

  async build(): Promise<void> {
    this.byPath.clear();
    this.byNorm.clear();
    this.broken.clear();
    const files = this.app.vault.getMarkdownFiles().filter((f) => this.isWordFile(f));
    await Promise.all(files.map((f) => this.load(f, false)));
    this.ready = true;
    this.trigger("changed");
  }

  async load(file: TFile, notify = true): Promise<void> {
    this.removePath(file.path, false);
    try {
      const content = await this.app.vault.cachedRead(file);
      const res = extractData(content);
      if (res) {
        this.byPath.set(file.path, { path: file.path, data: res.data });
        const list = this.byNorm.get(res.data.normalized_word) ?? [];
        list.push(file.path);
        this.byNorm.set(res.data.normalized_word, list);
      }
    } catch (e) {
      this.broken.set(file.path, { path: file.path, error: (e as Error).message });
    }
    if (notify) this.trigger("changed");
  }

  removePath(path: string, notify = true): void {
    const prev = this.byPath.get(path);
    if (prev) {
      const list = (this.byNorm.get(prev.data.normalized_word) ?? []).filter((p) => p !== path);
      if (list.length) this.byNorm.set(prev.data.normalized_word, list);
      else this.byNorm.delete(prev.data.normalized_word);
      this.byPath.delete(path);
    }
    this.broken.delete(path);
    if (notify) this.trigger("changed");
  }

  /** 正規化済みの語で検索。同期競合などで複数ファイルがあれば全て返す */
  get(normalized: string): IndexedWord[] {
    return (this.byNorm.get(normalized) ?? []).map((p) => this.byPath.get(p)!).filter(Boolean);
  }

  getByPath(path: string): IndexedWord | undefined {
    return this.byPath.get(path);
  }

  all(): IndexedWord[] {
    return [...this.byPath.values()];
  }

  normalizedWords(): string[] {
    return [...this.byNorm.keys()];
  }

  /** 関連候補探索用: 登録語 → 語形変化 */
  formsMap(): Map<string, string[]> {
    const m = new Map<string, string[]>();
    for (const w of this.byPath.values()) m.set(w.data.normalized_word, (w.data.forms ?? []).map((f) => f.toLowerCase()));
    return m;
  }
}
