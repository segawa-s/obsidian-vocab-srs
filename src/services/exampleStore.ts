// 作成した例文の保存。<folder>/Examples/<端末ID>.jsonl に追記し、全端末のファイルを読み合わせる。
// 単語ノートには書かないので、復習中に同期の競合が起きない。

import { App, Events, TFile, normalizePath } from "obsidian";
import { ExampleEntry, ExampleRequest, generateExamples, parseExampleLines } from "../core/examples";
import { ApiError, HttpFn } from "../core/http";
import { AiConfig } from "../core/ai";

/** 無料枠の毎分上限（15回/分とされる）を超えないよう、呼び出しの間隔をあける */
const MIN_INTERVAL_MS = 4500;
export const EXAMPLE_BATCH = 10;

export interface ExampleJob extends ExampleRequest {
  senseId: string;
}

export class ExampleStore extends Events {
  private byFile = new Map<string, ExampleEntry[]>();
  private latest: Map<string, ExampleEntry> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private apiChain: Promise<unknown> = Promise.resolve();
  private lastCall = 0;
  /** 生成中の語義（重複リクエストを防ぐ） */
  private pending = new Set<string>();
  /** 上限・キー無効などで止まった理由。止まっている間は呼ばない */
  stopped: ApiError | null = null;
  private stoppedAt = 0;

  constructor(
    private app: App,
    private getFolder: () => string,
    public deviceId: string,
  ) {
    super();
  }

  folder(): string {
    return normalizePath(`${this.getFolder()}/Examples`);
  }

  isExampleFile(f: unknown): f is TFile {
    return f instanceof TFile && f.extension === "jsonl" && f.path.startsWith(this.folder() + "/");
  }

  async loadAll(): Promise<void> {
    this.byFile.clear();
    const files = this.app.vault.getFiles().filter((f) => this.isExampleFile(f));
    await Promise.all(files.map((f) => this.loadFile(f, false)));
    this.changed();
  }

  async loadFile(file: TFile, notify = true): Promise<void> {
    try {
      this.byFile.set(file.path, parseExampleLines(await this.app.vault.read(file)));
    } catch {
      this.byFile.delete(file.path);
    }
    if (notify) this.changed();
  }

  removeFile(path: string): void {
    if (this.byFile.delete(path)) this.changed();
  }

  private changed(): void {
    this.latest = null;
    this.trigger("changed");
  }

  get(senseId: string): ExampleEntry | undefined {
    if (!this.latest) {
      const m = new Map<string, ExampleEntry>();
      for (const list of this.byFile.values())
        for (const e of list) {
          const cur = m.get(e.sense);
          if (!cur || cur.at < e.at) m.set(e.sense, e);
        }
      this.latest = m;
    }
    return this.latest.get(senseId);
  }

  isPending(senseId: string): boolean {
    return this.pending.has(senseId);
  }

  /** 止まってから10分たったら再開を試す（毎分上限による停止は時間で回復するため） */
  canCall(): boolean {
    if (this.stopped && this.stopped.kind !== "auth" && Date.now() - this.stoppedAt > 10 * 60 * 1000) this.stopped = null;
    return !this.stopped;
  }

  private path(): string {
    return normalizePath(`${this.folder()}/${this.deviceId}.jsonl`);
  }

  private append(entries: ExampleEntry[]): Promise<void> {
    if (!entries.length) return this.writeChain;
    const path = this.path();
    this.byFile.set(path, [...(this.byFile.get(path) ?? []), ...entries]);
    this.changed();
    const text = entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
    const job = async () => {
      if (!this.app.vault.getAbstractFileByPath(this.folder())) {
        try {
          await this.app.vault.createFolder(this.folder());
        } catch {
          // 既に存在
        }
      }
      const f = this.app.vault.getAbstractFileByPath(path);
      if (f instanceof TFile) await this.app.vault.append(f, text);
      else await this.app.vault.create(path, text);
    };
    this.writeChain = this.writeChain.then(job, job);
    return this.writeChain;
  }

  /**
   * 例文を作って保存する（最大 EXAMPLE_BATCH 件を1回のAPI呼び出しで）。
   * 呼び出しは直列化し、間隔をあける。作れた件数を返す。
   */
  generate(http: HttpFn, ai: AiConfig, jobs: ExampleJob[]): Promise<number> {
    const todo = jobs.filter((j) => !this.pending.has(j.senseId)).slice(0, EXAMPLE_BATCH);
    if (!todo.length) return Promise.resolve(0);
    for (const j of todo) this.pending.add(j.senseId);
    this.trigger("pending");
    const run = async (): Promise<number> => {
      try {
        if (!this.canCall()) return 0;
        const wait = this.lastCall + MIN_INTERVAL_MS - Date.now();
        if (wait > 0) await new Promise((r) => window.setTimeout(r, wait));
        this.lastCall = Date.now();
        const res = await generateExamples(http, ai, todo);
        const model = `${ai.name} ${ai.model}`;
        const at = new Date().toISOString();
        await this.append(res.map((g) => ({ sense: todo[g.index].senseId, word: todo[g.index].word, en: g.en, ja: g.ja || undefined, hl: g.hl, model, at, dev: this.deviceId })));
        return res.length;
      } catch (e) {
        if (e instanceof ApiError && (e.kind === "rate_limit" || e.kind === "auth" || e.kind === "no_key")) {
          this.stopped = e;
          this.stoppedAt = Date.now();
        }
        throw e;
      } finally {
        for (const j of todo) this.pending.delete(j.senseId);
        this.trigger("pending");
      }
    };
    const p = this.apiChain.then(run, run);
    this.apiChain = p.catch(() => undefined);
    return p;
  }
}
