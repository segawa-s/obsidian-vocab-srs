// 単語ノートの作成・更新。更新は vault.process（読み込み→変換→書き込みを原子的に実行）で行い、
// vocab ブロック以外の本文には触れない。ブロックが読めないノートは書き換えずにエラーにする。

import { App, TFile, normalizePath } from "obsidian";
import { applySummary, buildNewNote, extractData, replaceData, VocabParseError } from "../core/noteFormat";
import { fileNameForWord } from "../core/normalize";
import { WordData } from "../core/types";
import { nowIso } from "../core/ids";
import { t } from "../i18n";

export class WordRepository {
  constructor(
    private app: App,
    private getFolder: () => string,
  ) {}

  private async ensureFolder(path: string): Promise<void> {
    const parts = normalizePath(path).split("/");
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(cur)) {
        try {
          await this.app.vault.createFolder(cur);
        } catch {
          // 他の処理が同時に作成した場合など
        }
      }
    }
  }

  async create(data: WordData): Promise<TFile> {
    const dir = normalizePath(`${this.getFolder()}/Words`);
    await this.ensureFolder(dir);
    const base = fileNameForWord(data.normalized_word);
    let path = normalizePath(`${dir}/${base}.md`);
    // 正規化語は別でもファイル名が衝突する場合（記号除去後など）は連番を付ける
    for (let i = 2; this.app.vault.getAbstractFileByPath(path) || (await this.app.vault.adapter.exists(path)); i++) {
      path = normalizePath(`${dir}/${base} (${i}).md`);
    }
    return this.app.vault.create(path, buildNewNote(data));
  }

  /** ノートの単語データを更新する。mutator は現在のデータを受け取り新しいデータを返す */
  async update(path: string, mutator: (data: WordData) => WordData): Promise<WordData> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(t("services.noteNotFound", { path }));
    let result = null as WordData | null;
    await this.app.vault.process(file, (content) => {
      const ex = extractData(content);
      if (!ex) throw new VocabParseError(t("services.noVocabBlock"));
      const next = mutator(structuredClone(ex.data));
      next.updated_at = nowIso();
      result = next;
      return replaceData(content, next);
    });
    const saved = result;
    if (!saved) throw new Error(t("services.updateFailed"));
    await this.app.fileManager.processFrontMatter(file, (fm) => applySummary(fm as Record<string, unknown>, saved));
    return saved;
  }
}
