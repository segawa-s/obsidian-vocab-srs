// 復習ログの保存と、FSRS状態のキャッシュ。
// ログは <folder>/ReviewLog/<年>-<端末ID>.jsonl に1行1レビューで追記する。
// 各端末は自分のファイルにしか書かないため、ファイル単位の同期でも競合しない。

import { App, Events, TFile, normalizePath } from "obsidian";
import { CardState, ReviewLogEntry, makeScheduler, parseLogLines, replay, serializeLog } from "../core/srs";
import { FSRS } from "ts-fsrs";

export class ReviewStore extends Events {
  private logsByFile = new Map<string, ReviewLogEntry[]>();
  private cache: Map<string, CardState> | null = null;
  private schedulerCache: FSRS | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private app: App,
    private getFolder: () => string,
    private getRetention: () => number,
    public deviceId: string,
  ) {
    super();
  }

  logFolder(): string {
    return normalizePath(`${this.getFolder()}/ReviewLog`);
  }

  isLogFile(f: unknown): f is TFile {
    return f instanceof TFile && f.extension === "jsonl" && f.path.startsWith(this.logFolder() + "/");
  }

  scheduler(): FSRS {
    if (!this.schedulerCache) this.schedulerCache = makeScheduler({ desiredRetention: this.getRetention(), maximumInterval: 36500 });
    return this.schedulerCache;
  }

  invalidate(): void {
    this.cache = null;
    this.schedulerCache = null;
    this.trigger("changed");
  }

  async loadAll(): Promise<void> {
    this.logsByFile.clear();
    const files = this.app.vault.getFiles().filter((f) => this.isLogFile(f));
    await Promise.all(files.map((f) => this.loadFile(f, false)));
    this.invalidate();
  }

  async loadFile(file: TFile, notify = true): Promise<void> {
    try {
      this.logsByFile.set(file.path, parseLogLines(await this.app.vault.read(file)));
    } catch {
      this.logsByFile.delete(file.path);
    }
    if (notify) this.invalidate();
  }

  removeFile(path: string): void {
    if (this.logsByFile.delete(path)) this.invalidate();
  }

  allLogs(): ReviewLogEntry[] {
    return [...this.logsByFile.values()].flat();
  }

  states(): Map<string, CardState> {
    if (!this.cache) this.cache = replay(this.allLogs(), this.scheduler());
    return this.cache;
  }

  logsForCard(cardId: string): ReviewLogEntry[] {
    return this.allLogs()
      .filter((l) => l.card === cardId)
      .sort((a, b) => a.at.localeCompare(b.at));
  }

  private currentPath(): string {
    return normalizePath(`${this.logFolder()}/${new Date().getFullYear()}-${this.deviceId}.jsonl`);
  }

  /** 1件追記。書き込みは直列化し、メモリ上の状態も即時更新する */
  append(entry: ReviewLogEntry): Promise<void> {
    const path = this.currentPath();
    const list = this.logsByFile.get(path) ?? [];
    list.push(entry);
    this.logsByFile.set(path, list);
    this.cache = null;
    this.trigger("changed");
    const job = async () => {
      if (!this.app.vault.getAbstractFileByPath(this.logFolder())) {
        try {
          await this.app.vault.createFolder(this.logFolder());
        } catch {
          // 既に存在
        }
      }
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) await this.app.vault.append(file, serializeLog(entry));
      else await this.app.vault.create(path, serializeLog(entry));
    };
    this.writeChain = this.writeChain.then(job, job);
    return this.writeChain;
  }
}
