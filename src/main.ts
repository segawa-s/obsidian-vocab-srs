import { Events, MarkdownView, Notice, Plugin, TFile, WorkspaceLeaf, normalizePath, requestUrl } from "obsidian";
import { DATAMUSE_SECRET_ID, DEFAULT_SETTINGS, VocabSettings, VocabSettingTab, aiSecretId } from "./settings";
import { AI_PRESETS, AiConfig, aiReady, presetOf } from "./core/ai";
import { VocabIndex } from "./services/vocabIndex";
import { WordRepository } from "./services/wordRepo";
import { ReviewStore } from "./services/reviewStore";
import { EXAMPLE_BATCH, ExampleJob, ExampleStore } from "./services/exampleStore";
import { ReviewExample, pickExample } from "./core/examples";
import { LookupOptions } from "./services/lookup";
import { HttpFn } from "./core/http";
import { Wordlist } from "./core/suggest";
import { CefrIndex, CefrResult } from "./core/cefr";
import { setLanguage, t } from "./i18n";
import { newId } from "./core/ids";
import { NewWordInput, makeContext, newWordData, senseFromCandidate } from "./core/noteFormat";
import { normalizeWord } from "./core/normalize";
import { SenseCandidate, WordContext, WordData } from "./core/types";
import { CardRef, QueueOptions, buildQueue, localDateKey, masteryOf, retrievability, wordMastery } from "./core/srs";
import { Scored, interleave, pickBalanced, seededRandom, wordDifficulty } from "./core/order";
import { WordRow } from "./core/listQuery";
import { representativeByPos } from "./core/senses";
import { AddWordModal, AddWordPrefill } from "./ui/AddWordModal";
import { WordEditModal } from "./ui/WordEditModal";
import { HOME_VIEW, HomeView, renderDashboard } from "./ui/HomeView";
import { LIST_VIEW, ListView } from "./ui/ListView";
import { REVIEW_VIEW, ReviewView } from "./ui/ReviewView";
import { renderWordBlock } from "./ui/wordBlock";
import { renderExampleSentence } from "./ui/common";
import { DuplicateWordError } from "./errors";
import { translateCandidates } from "./core/gemini";
import { DEFAULT_DECK_NAMES, deckAfterRemoval, deckName, deckOf, deckRemovable, deckUsable, effectiveDeck } from "./core/decks";
import { LicensePayload, verifyLicense } from "./core/license";
import { syncIgnoreFilters, wordsIgnoreFilter } from "./core/graphHide";

export default class VocabPlugin extends Plugin {
  settings!: VocabSettings;
  index!: VocabIndex;
  repo!: WordRepository;
  reviews!: ReviewStore;
  examples!: ExampleStore;
  deviceId!: string;
  /** 閉じられた登録画面の入力内容（誤操作で閉じた場合の復元用・メモリのみ） */
  draft: AddWordPrefill | null = null;
  private wordlistCache: Wordlist | null = null;
  private cefrCache: CefrIndex | null = null;
  /** 有効な Pro ライセンスがあるか（起動時とキー入力時に確認） */
  license: LicensePayload | null = null;
  /** 単語帳の切り替え・名前変更・Pro の状態変化を画面に知らせる（"decks"） */
  readonly events = new Events();

  http: HttpFn = async (req) => {
    const r = await requestUrl({ url: req.url, method: req.method ?? "GET", headers: req.headers, body: req.body, throw: false });
    return { status: r.status, text: r.text };
  };

  async onload(): Promise<void> {
    await this.loadSettings();
    await this.refreshLicense();
    this.deviceId = this.loadDeviceId();
    const folder = () => this.settings.folder;
    this.index = new VocabIndex(this.app, folder);
    this.repo = new WordRepository(this.app, folder);
    this.reviews = new ReviewStore(this.app, folder, () => this.settings.desiredRetention, this.deviceId);
    this.examples = new ExampleStore(this.app, folder, this.deviceId);

    this.registerView(HOME_VIEW, (leaf) => new HomeView(leaf, this));
    this.registerView(LIST_VIEW, (leaf) => new ListView(leaf, this));
    this.registerView(REVIEW_VIEW, (leaf) => new ReviewView(leaf, this));

    this.registerMarkdownCodeBlockProcessor("vocab", (src, el, ctx) => renderWordBlock(this, src, el, ctx));
    this.registerMarkdownCodeBlockProcessor("vocab-dashboard", (_src, el, ctx) => {
      const child = renderDashboard(this, el);
      ctx.addChild(child);
    });

    this.addRibbonIcon("book-a", t("main.ribbon"), () => this.activateView(HOME_VIEW));
    this.addCommand({ id: "add-word", name: t("main.cmdAddWord"), callback: () => this.openAddModal() });
    this.addCommand({ id: "open-home", name: t("main.cmdOpenHome"), callback: () => this.activateView(HOME_VIEW) });
    this.addCommand({ id: "open-list", name: t("main.cmdOpenList"), callback: () => this.activateView(LIST_VIEW) });
    this.addCommand({ id: "start-review", name: t("main.cmdStartReview"), callback: () => this.activateView(REVIEW_VIEW) });
    this.addCommand({
      id: "edit-current-word",
      name: t("main.cmdEditCurrent"),
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        const ok = !!f && !!this.index.getByPath(f.path);
        if (ok && !checking) this.openEditModal(f.path);
        return ok;
      },
    });
    this.addCommand({
      id: "add-selection",
      name: t("main.cmdAddSelection"),
      editorCallback: (editor) => {
        const sel = editor.getSelection().trim();
        const line = editor.getLine(editor.getCursor("from").line).trim();
        this.openAddModal({ word: sel, contextSentence: line !== sel ? line : "" });
      },
    });

    this.addSettingTab(new VocabSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(async () => {
      await this.syncGraphHiding();
      if (!this.settings.scaffolded) {
        try {
          await this.ensureScaffold();
          this.settings.scaffolded = true;
          await this.saveSettings();
        } catch (e) {
          console.error("vocab-srs: scaffold failed", e);
        }
      }
      if (this.aiKeyLost())
        new Notice(t("main.keyLost", { name: presetOf(this.settings.aiProvider).name, last4: this.settings.aiKeyHint[this.settings.aiProvider] }), 15000);
      await Promise.all([this.index.build(), this.reviews.loadAll(), this.examples.loadAll()]);
      this.registerEvent(this.app.vault.on("create", (f) => this.onFileChanged(f.path, f instanceof TFile ? f : null)));
      this.registerEvent(this.app.vault.on("modify", (f) => this.onFileChanged(f.path, f instanceof TFile ? f : null)));
      this.registerEvent(this.app.vault.on("delete", (f) => this.onFileDeleted(f.path)));
      this.registerEvent(
        this.app.vault.on("rename", (f, old) => {
          this.onFileDeleted(old);
          this.onFileChanged(f.path, f instanceof TFile ? f : null);
        }),
      );
    });
  }

  private onFileChanged(path: string, file: TFile | null): void {
    if (!file) return;
    if (this.index.isWordFile(file)) void this.index.load(file);
    else if (this.reviews.isLogFile(file)) void this.reviews.loadFile(file);
    else if (this.examples.isExampleFile(file)) void this.examples.loadFile(file);
  }

  private onFileDeleted(path: string): void {
    this.index.removePath(path);
    this.reviews.removeFile(path);
    this.examples.removeFile(path);
  }

  private loadDeviceId(): string {
    const key = "vocab-srs-device-id";
    let id: string | null = null;
    try {
      id = this.app.loadLocalStorage(key) as string | null;
    } catch {
      id = null;
    }
    if (!id) {
      id = newId("d").replace(/^d-/, "dev").slice(0, 16);
      try {
        this.app.saveLocalStorage(key, id);
      } catch {
        // localStorage 不可の環境ではセッション限りのID
      }
    }
    return id;
  }

  async loadSettings(): Promise<void> {
    const saved = ((await this.loadData()) ?? {}) as Record<string, unknown>;
    // 0.1.0 の「AI翻訳オン/オフ」は廃止（キーの有無で決まる）
    let migrated = "useAI" in saved || "categories" in saved;
    delete saved.useAI;
    // カテゴリ（TOEIC など）は廃止し、単語帳に置き換えた
    delete saved.categories;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    setLanguage(this.settings.uiLanguage);
    this.settings.aiConfigs = { ...(this.settings.aiConfigs ?? {}) };
    this.settings.aiKeyFallback = { ...(this.settings.aiKeyFallback ?? {}) };
    this.settings.aiKeyHint = { ...(this.settings.aiKeyHint ?? {}) };
    const names = Array.isArray(this.settings.deckNames) ? this.settings.deckNames.map((x) => String(x ?? "")) : [];
    this.settings.deckNames = names.length ? names : [...DEFAULT_DECK_NAMES];
    // Gemini 専用だった頃の設定を、プロバイダー別の設定へ移す
    const r = this.settings as unknown as Record<string, unknown>;
    if (typeof saved.geminiModel === "string") {
      this.settings.aiConfigs.gemini ??= { baseUrl: "", model: saved.geminiModel };
      delete r.geminiModel;
      migrated = true;
    }
    if ("geminiKeyFallback" in saved || "geminiKeyHint" in saved) {
      if (saved.geminiKeyFallback) this.settings.aiKeyFallback.gemini ??= saved.geminiKeyFallback as string;
      if (saved.geminiKeyHint) this.settings.aiKeyHint.gemini ??= saved.geminiKeyHint as string;
      delete r.geminiKeyFallback;
      delete r.geminiKeyHint;
      migrated = true;
    }
    if (migrated) await this.saveSettings();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  hasSecretStorage(): boolean {
    return typeof this.app.secretStorage?.getSecret === "function";
  }

  private getSecret(id: string, fallback: string): string {
    if (this.hasSecretStorage()) return this.app.secretStorage.getSecret(id) ?? "";
    return fallback;
  }

  // ---- AI（Gemini / DeepSeek / OpenAI 互換） ----

  /** キーをシークレットストレージ（端末ごと）に置くか。false なら data.json（Vault と一緒に同期される） */
  private keyInSecret(): boolean {
    return this.hasSecretStorage() && this.settings.geminiKeyStorage !== "data";
  }

  getAiKey(provider = this.settings.aiProvider): string {
    return this.keyInSecret() ? this.app.secretStorage.getSecret(aiSecretId(provider)) ?? "" : this.settings.aiKeyFallback[provider] ?? "";
  }

  async setAiKey(provider: string, v: string): Promise<void> {
    if (this.keyInSecret()) this.app.secretStorage.setSecret(aiSecretId(provider), v);
    else this.settings.aiKeyFallback[provider] = v;
    // 保存できたかを後で確かめるための目印（キー本体ではなく末尾4文字だけ）
    if (v) this.settings.aiKeyHint[provider] = v.slice(-4);
    else delete this.settings.aiKeyHint[provider];
    await this.saveSettings();
  }

  /** 保存先を切り替え、全プロバイダーのキーを移す */
  async setKeyStorage(target: "secret" | "data"): Promise<void> {
    const keys = AI_PRESETS.map((p) => [p.id, this.getAiKey(p.id)] as const);
    for (const [id, key] of keys) {
      if (this.hasSecretStorage()) this.app.secretStorage.setSecret(aiSecretId(id), target === "secret" ? key : "");
      if (target === "data" && key) this.settings.aiKeyFallback[id] = key;
      else delete this.settings.aiKeyFallback[id];
    }
    this.settings.geminiKeyStorage = target;
    await this.saveSettings();
  }

  /** プロバイダーの接続先とモデル（ユーザーの変更があればそれを優先） */
  aiEndpoint(provider = this.settings.aiProvider): { baseUrl: string; model: string } {
    const pre = presetOf(provider);
    const own = this.settings.aiConfigs[provider];
    return { baseUrl: own?.baseUrl || pre.baseUrl, model: own?.model || pre.model };
  }

  /** 今使う AI の設定。キーやモデルが揃っていなければ null */
  aiConfig(): AiConfig | null {
    const pre = presetOf(this.settings.aiProvider);
    const ep = this.aiEndpoint(pre.id);
    const cfg: AiConfig = { name: pre.name, format: pre.format, baseUrl: ep.baseUrl, model: ep.model, apiKey: this.getAiKey(pre.id) };
    return aiReady(cfg, pre.needsKey) ? cfg : null;
  }

  /** 設定画面の「接続テスト」。短い定義を1件だけ訳させて、結果を文章で返す */
  async testAI(): Promise<string> {
    const cfg = this.aiConfig();
    const pre = presetOf(this.settings.aiProvider);
    if (!cfg) return t("main.testNotReady", { name: pre.name });
    try {
      const r = await translateCandidates(this.http, cfg, "conduct", [
        { pos: "verb", meaning_ja: "", definition_en: "To carry out (something organized)", source: "api" },
      ]);
      return t("main.testOk", { meaning: r[0].meaning_ja, name: cfg.name, model: cfg.model });
    } catch (e) {
      return t("main.testFailed", { error: (e as Error).message });
    }
  }

  /** 以前保存したはずのキーが見つからない（保存先から失われた） */
  aiKeyLost(provider = this.settings.aiProvider): boolean {
    return !!this.settings.aiKeyHint[provider] && !this.getAiKey(provider);
  }

  getDatamuseKey(): string {
    return this.getSecret(DATAMUSE_SECRET_ID, this.settings.datamuseKeyFallback);
  }

  async setDatamuseKey(v: string): Promise<void> {
    if (this.hasSecretStorage()) this.app.secretStorage.setSecret(DATAMUSE_SECRET_ID, v);
    else {
      this.settings.datamuseKeyFallback = v;
      await this.saveSettings();
    }
  }

  lookupOptions(): LookupOptions {
    return {
      useEnglishFallback: this.settings.useEnglishFallback,
      ai: this.aiConfig(),
      maxTranslate: this.settings.maxTranslate,
    };
  }

  /** 同梱語彙リストは初回の補完時に遅延生成（起動を軽くするため） */
  async wordlist(): Promise<Wordlist> {
    if (!this.wordlistCache) {
      const { WORDLIST, WORDLIST_LEVELS } = await import("./data/wordlist.generated");
      this.wordlistCache = new Wordlist(WORDLIST, WORDLIST_LEVELS);
    }
    return this.wordlistCache;
  }

  /** CEFR 表（CEFR-J / Octanove）と頻度リストを読み込む。復習開始時に呼ぶ */
  async loadCefr(): Promise<void> {
    await this.wordlist();
    if (!this.cefrCache) {
      const { CEFR_TABLE } = await import("./data/cefr.generated");
      this.cefrCache = new CefrIndex(CEFR_TABLE);
    }
  }

  /** 単語の難易度。loadCefr() 前は null */
  cefrOf(word: string, pos?: string): CefrResult | null {
    if (!this.cefrCache || !this.wordlistCache) return null;
    const wl = this.wordlistCache;
    return this.cefrCache.levelOf(word, pos, (w) => wl.levelOf(w));
  }

  // ---- 単語データ操作 ----

  async createWord(input: NewWordInput): Promise<string> {
    const norm = normalizeWord(input.word);
    const existing = this.index.get(norm);
    if (existing.length) throw new DuplicateWordError(existing[0].path);
    const data = newWordData(input);
    const file = await this.repo.create(data);
    await this.index.load(file);
    this.examplesForWord(file.path);
    return file.path;
  }

  async addSenses(path: string, cands: SenseCandidate[]): Promise<WordData> {
    const data = await this.repo.update(path, (d) => {
      d.senses.push(...cands.map((c) => senseFromCandidate(c)));
      return d;
    });
    await this.reloadPath(path);
    this.examplesForWord(path);
    return data;
  }

  async addContext(path: string, ctx: Omit<WordContext, "id" | "registered_at">): Promise<WordData> {
    const data = await this.repo.update(path, (d) => {
      if (ctx.sentence.trim()) d.contexts.push(makeContext(ctx));
      return d;
    });
    await this.reloadPath(path);
    return data;
  }

  async updateWord(path: string, mutator: (d: WordData) => WordData): Promise<WordData> {
    const data = await this.repo.update(path, mutator);
    await this.reloadPath(path);
    this.examplesForWord(path);
    return data;
  }

  /**
   * 登録・語義の追加のあと、例文の無い語義の例文をすぐ作る（裏で実行し、登録の操作は待たせない）。
   * AI が未設定なら何もしない（復習のときに単語だけで出題される）。
   */
  examplesForWord(path: string): void {
    if (!this.settings.exampleQuiz || !this.aiConfig()) return;
    const w = this.index.getByPath(path);
    if (!w) return;
    const refs = w.data.senses.filter((s) => !s.suspended).map((s) => ({ path, senseId: s.id }));
    const before = new Set(refs.filter((r) => this.examples.get(r.senseId)).map((r) => r.senseId));
    this.fillExamples(refs).then(
      (n) => {
        if (!n) return;
        // 作れた例文をその場で見せる（通知をタップすると単語ノートを開く）
        const frag = createFragment();
        frag.createDiv({ cls: "vocab-notice-title", text: t("main.examplesCreated", { word: w.data.word, n }) });
        for (const r of refs) {
          if (before.has(r.senseId)) continue;
          const ex = this.reviewExample(path, r.senseId);
          if (!ex || ex.source !== "generated") continue;
          renderExampleSentence(frag.createDiv({ cls: "vocab-notice-example" }), ex, "vocab-notice-en");
        }
        const notice = new Notice(frag, 10000);
        notice.messageEl.addEventListener("click", () => void this.openWord(path));
      },
      (e) => new Notice(t("main.examplesFailed", { word: w.data.word, error: (e as Error).message }), 8000),
    );
  }

  private async reloadPath(path: string): Promise<void> {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) await this.index.load(f);
  }

  // ---- グラフビューから隠す ----

  /**
   * 単語フォルダを Obsidian の「除外するファイル」（設定 → ファイルとリンク）に入れる／外す。
   * vault.getConfig / setConfig は公開 API に型が無いので、使えない環境では何もしない（false を返す）。
   */
  async syncGraphHiding(): Promise<boolean> {
    const vault = this.app.vault as unknown as { getConfig?: (k: string) => unknown; setConfig?: (k: string, v: unknown) => void };
    if (typeof vault.getConfig !== "function" || typeof vault.setConfig !== "function") return false;
    const raw = vault.getConfig("userIgnoreFilters");
    const current = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
    const desired = this.settings.hideFromGraph ? wordsIgnoreFilter(this.settings.folder) : null;
    const r = syncIgnoreFilters(current, desired, this.settings.ignoreFilterAdded);
    if (r.changed) vault.setConfig("userIgnoreFilters", r.filters);
    if (r.added !== this.settings.ignoreFilterAdded) {
      this.settings.ignoreFilterAdded = r.added;
      await this.saveSettings();
    }
    return true;
  }

  // ---- 単語帳と Pro ----

  get isPro(): boolean {
    return !!this.license;
  }

  async refreshLicense(): Promise<boolean> {
    this.license = this.settings.licenseKey.trim() ? await verifyLicense(this.settings.licenseKey) : null;
    return this.isPro;
  }

  deckCount(): number {
    return Math.max(1, this.settings.deckNames.length);
  }

  deckLabel(n: number): string {
    return deckName(this.settings.deckNames, n);
  }

  deckUsable(n: number): boolean {
    return n <= this.deckCount() && deckUsable(n, this.isPro);
  }

  /** いま選んでいる単語帳（使えない番号なら 1） */
  activeDeck(): number {
    return effectiveDeck(this.settings.activeDeck, this.deckCount(), this.isPro);
  }

  async setActiveDeck(n: number): Promise<void> {
    if (!this.deckUsable(n) || (n === this.settings.activeDeck && n === this.settings.lastAddDeck)) return;
    this.settings.activeDeck = n;
    // 開いている単語帳が、次に登録する単語の初期値になる（登録画面で別の単語帳を選べばそちらが次の初期値）
    this.settings.lastAddDeck = n;
    await this.saveSettings();
    this.notifyDecks();
  }

  /** 単語帳を 1 つ増やして選択する（Pro のみ）。名前は番号 */
  async addDeck(): Promise<number | null> {
    if (!this.isPro) return null;
    const n = this.settings.deckNames.length + 1;
    this.settings.deckNames.push(String(n));
    this.settings.activeDeck = n;
    this.settings.lastAddDeck = n;
    await this.saveSettings();
    this.notifyDecks();
    return n;
  }

  /**
   * 単語帳を削除する。中の単語は moveTo へ移すか、trash なら単語ノートごとゴミ箱へ（復習の記録は残る）。
   * 後ろの単語帳は番号を 1 つずつ詰め、単語のノートも書き換える。
   */
  async deleteDeck(removed: number, opts: { moveTo: number } | { trash: true }): Promise<{ moved: number; trashed: number }> {
    if (!deckRemovable(removed, this.deckCount())) throw new Error(`deck ${removed} cannot be removed`);
    const moveTo = "moveTo" in opts ? opts.moveTo : 1;
    if ("moveTo" in opts && (moveTo === removed || moveTo < 1 || moveTo > this.deckCount())) throw new Error(`invalid target deck ${moveTo}`);
    let moved = 0;
    let trashed = 0;
    for (const w of [...this.index.all()]) {
      const cur = deckOf(w.data);
      if (cur === removed && "trash" in opts) {
        const f = this.app.vault.getAbstractFileByPath(w.path);
        if (f instanceof TFile) {
          await this.app.fileManager.trashFile(f);
          trashed++;
        }
        continue;
      }
      const next = deckAfterRemoval(cur, removed, moveTo);
      if (next === cur) continue;
      await this.repo.update(w.path, (d) => ({ ...d, deck: next }));
      await this.reloadPath(w.path);
      if (cur === removed) moved++;
    }
    this.settings.deckNames.splice(removed - 1, 1);
    this.settings.activeDeck = deckAfterRemoval(this.settings.activeDeck, removed, moveTo);
    this.settings.lastAddDeck = deckAfterRemoval(this.settings.lastAddDeck, removed, moveTo);
    await this.saveSettings();
    this.notifyDecks();
    return { moved, trashed };
  }

  async renameDeck(n: number, name: string): Promise<void> {
    if (n < 1 || n > this.deckCount()) return;
    this.settings.deckNames[n - 1] = name.trim();
    await this.saveSettings();
    this.notifyDecks();
  }

  notifyDecks(): void {
    this.events.trigger("decks");
  }

  /** 単語帳の選択欄を出すか（Pro、または 1 以外に単語がある） */
  decksVisible(): boolean {
    return this.isPro || this.index.all().some((w) => deckOf(w.data) !== 1);
  }

  /** 単語を入れられる単語帳（current は使えなくても残す＝移動前の場所を表示するため） */
  deckChoices(current?: number): { n: number; label: string }[] {
    const out: { n: number; label: string }[] = [];
    for (let n = 1; n <= this.deckCount(); n++) if (this.deckUsable(n) || n === current) out.push({ n, label: this.deckLabel(n) });
    if (current && current > this.deckCount()) out.push({ n: current, label: this.deckLabel(current) });
    return out;
  }

  /** 登録画面の選択肢。すべての単語帳を出し、使えないものは鍵付き（選べない） */
  allDeckChoices(): { n: number; label: string; locked: boolean }[] {
    return Array.from({ length: this.deckCount() }, (_, i) => ({ n: i + 1, label: this.deckLabel(i + 1), locked: !this.deckUsable(i + 1) }));
  }

  /** 新しい単語の登録先の初期値＝最後に開いた、または登録した単語帳（使えなければ 1） */
  addDeckDefault(): number {
    return effectiveDeck(this.settings.lastAddDeck, this.deckCount(), this.isPro);
  }

  async rememberAddDeck(n: number): Promise<void> {
    if (this.settings.lastAddDeck === n) return;
    this.settings.lastAddDeck = n;
    await this.saveSettings();
  }

  deckWordCount(n: number): number {
    return this.index.all().filter((w) => deckOf(w.data) === n).length;
  }

  /** 復習カード。deck を省略すると選択中の単語帳、null ならすべて */
  cardRefs(deck: number | null = this.activeDeck()): CardRef[] {
    const out: CardRef[] = [];
    for (const w of this.index.all()) {
      if (deck !== null && deckOf(w.data) !== deck) continue;
      for (const s of w.data.senses) {
        if (s.suspended || !s.meaning_ja.trim()) continue;
        out.push({ cardId: s.card_id, word: w.data.normalized_word, senseId: s.id, path: w.path });
      }
    }
    return out;
  }

  /**
   * 復習セッションの出題順。新規カードは易しい語・難しい語を半々に選び、
   * 全体を易しい／難しいが交互になるよう並べる（同じ単語・同じ頭文字の連続は避ける）。
   */
  /** 1日の復習上限と、上限で絞るときの優先度（思い出せる確率） */
  queueOptions(now: Date): QueueOptions {
    const sch = this.reviews.scheduler();
    return { reviewLimit: this.settings.reviewLimit, retrievability: (st) => retrievability(st, sch, now) ?? 0 };
  }

  async sessionQueue(now: Date): Promise<CardRef[]> {
    const wl = await this.wordlist();
    const day = localDateKey(now);
    const states = this.reviews.states();
    const newScore = (r: CardRef): Scored<CardRef> => ({ item: r, word: r.word, score: wordDifficulty(r.word, (w) => wl.levelOf(w), wl.levelCount) });
    const picker = (fresh: CardRef[], n: number) => pickBalanced(fresh.map(newScore), n, seededRandom(day)).map((s) => s.item);
    const q = buildQueue(this.cardRefs(), states, now, this.settings.newPerDay, this.reviews.allLogs(), picker, this.queueOptions(now));
    // 復習カードは FSRS の difficulty（1〜10）を 0〜1 に換算
    const dueScored = q.due.map((r): Scored<CardRef> => {
      const d = states.get(r.cardId)?.card.difficulty ?? 5;
      return { item: r, word: r.word, score: Math.min(1, Math.max(0, (d - 1) / 9)) };
    });
    return interleave([...dueScored, ...q.fresh.map(newScore)], seededRandom(`${day}:order:${now.getHours()}`)).map((s) => s.item);
  }

  wordRows(): WordRow[] {
    const states = this.reviews.states();
    return this.index.all().map(({ path, data }) => {
      const active = data.senses.filter((s) => !s.suspended);
      const st = active.map((s) => states.get(s.card_id));
      const dues = st.filter((x) => !!x).map((x) => x.card.due.getTime());
      const reps = representativeByPos(data.senses, 1).flatMap((g) => g.senses.map((s) => s.meaning_ja));
      return {
        path,
        word: data.word,
        normalized: data.normalized_word,
        pos: [...new Set(data.senses.map((s) => s.pos))],
        meaning: reps.filter((m) => m).join("；"),
        allMeanings: data.senses.map((s) => s.meaning_ja + " " + (s.user_note ?? "")).join(" "),
        deck: deckOf(data),
        createdAt: data.created_at,
        mastery: wordMastery(st.map((x) => masteryOf(x))),
        nextReview: dues.length ? new Date(Math.min(...dues)) : null,
        senseCount: data.senses.length,
      };
    });
  }

  // ---- 復習用の例文 ----

  /** 復習画面に出す例文（無ければ null） */
  reviewExample(path: string, senseId: string): ReviewExample | null {
    const w = this.index.getByPath(path);
    const sense = w?.data.senses.find((s) => s.id === senseId);
    if (!w || !sense) return null;
    return pickExample(w.data, sense, this.examples.get(senseId));
  }

  /** 例文がまだ無い語義を、作成依頼の形にする */
  private exampleJobs(refs: { path: string; senseId: string }[], force = false): ExampleJob[] {
    const out: ExampleJob[] = [];
    const seen = new Set<string>();
    for (const r of refs) {
      if (seen.has(r.senseId)) continue;
      seen.add(r.senseId);
      const w = this.index.getByPath(r.path);
      const s = w?.data.senses.find((x) => x.id === r.senseId);
      if (!w || !s || !s.meaning_ja.trim()) continue;
      if (!force && pickExample(w.data, s, this.examples.get(s.id))) continue;
      out.push({ senseId: s.id, word: w.data.word, pos: s.pos, meaning_ja: s.meaning_ja, definition_en: s.definition_en });
    }
    return out;
  }

  canGenerateExamples(): boolean {
    return !!this.aiConfig() && this.examples.canCall();
  }

  /** 指定カードの例文を（無いものだけ）まとめて作る。エラーは呼び出し側へ */
  async fillExamples(refs: { path: string; senseId: string }[], force = false): Promise<number> {
    const ai = this.aiConfig();
    if (!ai) return 0;
    const jobs = this.exampleJobs(refs, force);
    let made = 0;
    for (let i = 0; i < jobs.length; i += EXAMPLE_BATCH) {
      if (!this.examples.canCall()) break;
      made += await this.examples.generate(this.http, ai, jobs.slice(i, i + EXAMPLE_BATCH));
    }
    return made;
  }

  missingExampleCount(): number {
    return this.exampleJobs(this.cardRefs(null)).length;
  }

  /** 全カードの未作成の例文を作る（設定画面から実行） */
  async generateAllExamples(): Promise<void> {
    const ai = this.aiConfig();
    if (!ai) {
      new Notice(t("main.aiNotSet"));
      return;
    }
    const total = this.missingExampleCount();
    if (!total) {
      new Notice(t("main.allHaveExamples"));
      return;
    }
    const n = new Notice(t("main.generating", { made: 0, total }), 0);
    let made = 0;
    try {
      const jobs = this.exampleJobs(this.cardRefs(null));
      for (let i = 0; i < jobs.length; i += EXAMPLE_BATCH) {
        made += await this.examples.generate(this.http, ai, jobs.slice(i, i + EXAMPLE_BATCH));
        n.setMessage(t("main.generating", { made, total }));
      }
      n.setMessage(t("main.generated", { made }) + (made < total ? t("main.generatedSkipped", { n: total - made }) : ""));
    } catch (e) {
      n.setMessage(t("main.generateAborted", { made, error: (e as Error).message }));
    }
    window.setTimeout(() => n.hide(), 8000);
  }

  // ---- 画面遷移 ----

  openAddModal(prefill?: AddWordPrefill): void {
    new AddWordModal(this.app, this, prefill).open();
  }

  openEditModal(path: string): void {
    new WordEditModal(this.app, this, path).open();
  }

  async openWord(path: string): Promise<void> {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) {
      new Notice(t("main.noteNotFound"));
      return;
    }
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(f);
    const view = leaf.view;
    if (view instanceof MarkdownView && view.getMode() === "source") {
      // 単語ノートは閲覧モードの方が操作しやすい（ボタン類が使える）
      await leaf.setViewState({ ...leaf.getViewState(), state: { ...leaf.getViewState().state, mode: "preview" } });
    }
  }

  /** 表示言語の変更後、開いているプラグインの画面を作り直す（タイトルも含めて新しい言語で描画するため） */
  async refreshViews(): Promise<void> {
    for (const type of [HOME_VIEW, LIST_VIEW, REVIEW_VIEW]) {
      for (const leaf of this.app.workspace.getLeavesOfType(type)) {
        const state = leaf.getViewState();
        await leaf.setViewState({ type: "empty" });
        await leaf.setViewState(state);
      }
    }
  }

  async activateView(type: string): Promise<WorkspaceLeaf> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(type)[0];
    if (!leaf) {
      leaf = ws.getLeaf(type === LIST_VIEW ? "tab" : false);
      await leaf.setViewState({ type, active: true });
    }
    await ws.revealLeaf(leaf);
    // 開いた画面にキー入力が届くよう、前面のタブにする（キーボードだけで続けて操作できる）
    ws.setActiveLeaf(leaf, { focus: true });
    return leaf;
  }

  /** 初回: Dashboard.md と Vocabulary.base を作成（既存なら何もしない） */
  async ensureScaffold(): Promise<void> {
    const dir = normalizePath(this.settings.folder);
    if (!this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
    const dash = normalizePath(`${dir}/Dashboard.md`);
    if (!this.app.vault.getAbstractFileByPath(dash)) await this.app.vault.create(dash, `# ${t("main.dashboardTitle")}\n\n\`\`\`vocab-dashboard\n\`\`\`\n`);
    const base = normalizePath(`${dir}/Vocabulary.base`);
    if (!this.app.vault.getAbstractFileByPath(base)) await this.app.vault.create(base, baseFileContent(`${dir}/Words`));
  }
}

function baseFileContent(wordsDir: string): string {
  return `filters:
  and:
    - file.inFolder("${wordsDir}")
    - file.ext == "md"
properties:
  note.word:
    displayName: ${t("main.baseWord")}
  note.pos:
    displayName: ${t("main.basePos")}
  note.meanings:
    displayName: ${t("main.baseMeanings")}
  note.deck:
    displayName: ${t("main.baseDeck")}
  note.created_at:
    displayName: ${t("main.baseCreated")}
views:
  - type: table
    name: ${t("main.baseTableView")}
    order:
      - note.word
      - note.pos
      - note.meanings
      - note.deck
      - note.created_at
    sort:
      - property: note.created_at
        direction: DESC
  - type: list
    name: ${t("main.baseListView")}
    order:
      - note.word
      - note.meanings
    sort:
      - property: note.word
        direction: ASC
`;
}
