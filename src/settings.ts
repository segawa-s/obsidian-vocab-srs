import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type VocabPlugin from "./main";
import { AI_PRESETS, presetOf } from "./core/ai";
import { LANGUAGES, Lang, setLanguage, t } from "./i18n";
import { DEFAULT_DECK_NAMES, deckRemovable } from "./core/decks";
import { DeckDeleteModal } from "./ui/DeckModals";
import { PRO_URL } from "./core/license";

export interface VocabSettings {
  /** UI の表示言語 */
  uiLanguage: Lang;
  folder: string;
  /** 日本語版 Wiktionary に無い語は英語版の翻訳表から日本語訳を探す */
  useEnglishFallback: boolean;
  /** 使う AI（AI_PRESETS の id） */
  aiProvider: string;
  /** プロバイダーごとの接続先・モデル（空ならプリセットの既定値） */
  aiConfigs: Record<string, { baseUrl: string; model: string }>;
  /** 1回のAI翻訳で訳す英語定義の上限（無料枠の消費を抑える） */
  maxTranslate: number;
  onlineSuggest: boolean;
  /** 単語帳の名前。長さが単語帳の数 */
  deckNames: string[];
  /** 選択中の単語帳（1始まり） */
  activeDeck: number;
  /** 前回、新しい単語を登録した単語帳（次の登録の初期値） */
  lastAddDeck: number;
  /** 単語ノートをグラフビューと検索に出さない（Obsidian の「除外するファイル」を使う） */
  hideFromGraph: boolean;
  /** このプラグインが「除外するファイル」に足したフィルター（外すときに使う） */
  ignoreFilterAdded: string;
  /** Pro ライセンスキー */
  licenseKey: string;
  newPerDay: number;
  /** 1日に復習するカード（新規以外）の上限。超えた分は翌日以降に回し、その日は新規も減らす。0 で無制限 */
  reviewLimit: number;
  desiredRetention: number;
  showExampleOnFront: boolean;
  /** 復習で「例文の中の色付きの語の意味を答える」形式にする */
  exampleQuiz: boolean;
  defaultCheckedPerPos: number;
  /** AI キーの保存先（全プロバイダー共通。名前は旧版との互換のため）。secret=この端末のシークレットストレージ／data=data.json（同期される・平文） */
  geminiKeyStorage: "secret" | "data";
  /** data 保存時、または SecretStorage が使えない環境でのキー本体（プロバイダー別） */
  aiKeyFallback: Record<string, string>;
  /** 保存済みの目印（キーの末尾4文字・プロバイダー別）。キーが失われたことを検知するために使う */
  aiKeyHint: Record<string, string>;
  datamuseKeyFallback: string;
  /** Dashboard.md / Vocabulary.base を作成済みか（削除後に再生成しないため） */
  scaffolded: boolean;
}

export const DEFAULT_SETTINGS: VocabSettings = {
  uiLanguage: "en",
  folder: "Vocabulary",
  useEnglishFallback: true,
  aiProvider: "gemini",
  aiConfigs: {},
  maxTranslate: 12,
  onlineSuggest: true,
  deckNames: [...DEFAULT_DECK_NAMES],
  activeDeck: 1,
  lastAddDeck: 1,
  hideFromGraph: true,
  ignoreFilterAdded: "",
  licenseKey: "",
  newPerDay: 20,
  reviewLimit: 100,
  desiredRetention: 0.9,
  showExampleOnFront: true,
  exampleQuiz: true,
  defaultCheckedPerPos: 3,
  geminiKeyStorage: "secret",
  aiKeyFallback: {},
  aiKeyHint: {},
  datamuseKeyFallback: "",
  scaffolded: false,
};

export const GEMINI_SECRET_ID = "vocab-srs-gemini-key";
/** プロバイダーごとのシークレットの ID（Gemini は旧版の ID をそのまま使う） */
export function aiSecretId(provider: string): string {
  return provider === "gemini" ? GEMINI_SECRET_ID : `vocab-srs-ai-key-${provider}`;
}
export const DATAMUSE_SECRET_ID = "vocab-srs-datamuse-key";

export class VocabSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: VocabPlugin,
  ) {
    super(app, plugin);
  }

  /** 単語帳の名前（変更可）と、2 以降を使うための Pro ライセンス */
  private renderDecks(containerEl: HTMLElement): void {
    const p = this.plugin;
    new Setting(containerEl).setName(t("settings.headingDecks")).setDesc(t("settings.decksDesc")).setHeading();
    p.settings.deckNames.forEach((name, i) => {
      const n = i + 1;
      const usable = p.deckUsable(n);
      const row = new Setting(containerEl)
        .setName(t("settings.deckN", { n }))
        .setDesc(usable ? t("settings.deckWords", { n: p.deckWordCount(n) }) : t("settings.deckLocked"))
        .addText((text) => {
          text.setPlaceholder(String(n)).setValue(name);
          text.inputEl.maxLength = 40;
          text.onChange(async (v) => {
            p.settings.deckNames[i] = v.trim();
            await p.saveSettings();
            p.notifyDecks();
          });
        });
      if (deckRemovable(n, p.deckCount())) {
        row.addExtraButton((b) =>
          b
            .setIcon("trash")
            .setTooltip(t("decks.delete"))
            .onClick(() => new DeckDeleteModal(this.app, p, n, () => this.display()).open()),
        );
      }
      if (!usable) row.settingEl.addClass("vocab-deck-locked");
    });
    if (p.isPro) {
      new Setting(containerEl).addButton((b) =>
        b.setButtonText(t("settings.deckAdd")).onClick(async () => {
          await p.addDeck();
          this.display();
        }),
      );
    }

    const lic = new Setting(containerEl).setName(t("settings.license"));
    const status = () => {
      lic.descEl.empty();
      if (p.license) lic.descEl.setText(t("settings.licenseActive", { id: p.license.id }));
      else if (PRO_URL) {
        lic.descEl.appendText(t("settings.licenseDesc") + " ");
        lic.descEl.createEl("a", { text: t("settings.licenseGet"), href: PRO_URL });
      } else lic.descEl.setText(t("settings.licenseSoon"));
    };
    status();
    lic.addText((text) => {
      text.setPlaceholder("VSRS1.…").setValue(p.settings.licenseKey);
      text.inputEl.spellcheck = false;
      text.inputEl.addClass("vocab-license-input");
      text.onChange(async (v) => {
        p.settings.licenseKey = v.trim();
        await p.saveSettings();
        const was = p.isPro;
        const ok = await p.refreshLicense();
        if (v.trim() && !ok) {
          lic.descEl.setText(t("settings.licenseInvalid"));
          lic.descEl.addClass("mod-warning");
        } else lic.descEl.removeClass("mod-warning");
        if (ok !== was) {
          if (ok) new Notice(t("settings.licenseThanks"));
          p.notifyDecks();
          this.display();
        } else if (ok || !v.trim()) status();
      });
    });
  }

  display(): void {
    const { containerEl } = this;
    const p = this.plugin;
    containerEl.empty();

    new Setting(containerEl)
      .setName(t("settings.language"))
      .setDesc(t("settings.languageDesc"))
      .addDropdown((d) => {
        for (const l of LANGUAGES) d.addOption(l.id, l.label);
        d.setValue(p.settings.uiLanguage).onChange(async (v) => {
          p.settings.uiLanguage = v as Lang;
          setLanguage(v as Lang);
          await p.saveSettings();
          this.display();
          await p.refreshViews();
        });
      });

    new Setting(containerEl).setName(t("settings.folder")).setDesc(t("settings.folderDesc")).addText((text) =>
      text.setValue(p.settings.folder).onChange(async (v) => {
        p.settings.folder = v.trim().replace(/\/+$/, "") || "Vocabulary";
        await p.saveSettings();
        await p.syncGraphHiding();
      }),
    );
    new Setting(containerEl)
      .setName(t("settings.hideFromGraph"))
      .setDesc(t("settings.hideFromGraphDesc"))
      .addToggle((tg) =>
        tg.setValue(p.settings.hideFromGraph).onChange(async (v) => {
          p.settings.hideFromGraph = v;
          await p.saveSettings();
          if (!(await p.syncGraphHiding()) && v) new Notice(t("settings.hideFromGraphUnavailable"));
        }),
      );

    new Setting(containerEl).setName(t("settings.headingDictionary")).setHeading();
    new Setting(containerEl)
      .setName(t("settings.englishFallback"))
      .setDesc(t("settings.englishFallbackDesc"))
      .addToggle((tg) =>
        tg.setValue(p.settings.useEnglishFallback).onChange(async (v) => {
          p.settings.useEnglishFallback = v;
          await p.saveSettings();
        }),
      );

    new Setting(containerEl).setName(t("settings.headingAi")).setHeading();
    const pre = presetOf(p.settings.aiProvider);
    const intro = createFragment();
    intro.append(t("settings.aiIntro1"));
    intro.createEl("br");
    intro.append(t("settings.aiIntro2"));
    new Setting(containerEl)
      .setName(t("settings.aiProvider"))
      .setDesc(intro)
      .addDropdown((d) => {
        for (const x of AI_PRESETS) d.addOption(x.id, x.name);
        d.setValue(pre.id).onChange(async (v) => {
          p.settings.aiProvider = v;
          await p.saveSettings();
          this.display();
        });
      });

    const setEndpoint = async (patch: Partial<{ baseUrl: string; model: string }>) => {
      p.settings.aiConfigs[pre.id] = { ...(p.settings.aiConfigs[pre.id] ?? { baseUrl: "", model: "" }), ...patch };
      await p.saveSettings();
      renderStatus();
    };
    if (pre.format === "openai")
      new Setting(containerEl)
        .setName(t("settings.apiUrl"))
        .setDesc(pre.baseUrl ? t("settings.apiUrlDescDefault", { url: pre.baseUrl }) : t("settings.apiUrlDescExample"))
        .addText((text) =>
          text
            .setPlaceholder(pre.baseUrl || "https://…")
            .setValue(p.settings.aiConfigs[pre.id]?.baseUrl ?? "")
            .onChange((v) => void setEndpoint({ baseUrl: v.trim() })),
        );
    new Setting(containerEl)
      .setName(t("settings.model"))
      .setDesc(pre.model ? t("settings.modelDescDefault", { model: pre.model }) : t("settings.modelDescNone"))
      .addText((text) =>
        text
          .setPlaceholder(pre.model || t("settings.modelPlaceholder"))
          .setValue(p.settings.aiConfigs[pre.id]?.model ?? "")
          .onChange((v) => void setEndpoint({ model: v.trim() })),
      );

    const keyDesc = createFragment();
    keyDesc.append(pre.note);
    if (pre.id === "gemini") {
      keyDesc.createEl("br");
      keyDesc.append(t("settings.geminiKeyTip"));
    }
    new Setting(containerEl)
      .setName(t(pre.needsKey ? "settings.apiKey" : "settings.apiKeyOptional", { name: pre.name }))
      .setDesc(keyDesc)
      .addText((text) => {
        text.inputEl.type = "password";
        text.setPlaceholder(p.getAiKey(pre.id) ? t("settings.keyPlaceholderSaved") : t("settings.keyPlaceholderEmpty"));
        text.onChange(async (v) => {
          await p.setAiKey(pre.id, v.trim());
          renderStatus();
        });
      })
      .addButton((b) =>
        b.setButtonText(t("settings.testConnection")).onClick(async () => {
          b.setDisabled(true);
          b.setButtonText(t("settings.testing"));
          const msg = await p.testAI();
          new Notice(msg, 10000);
          b.setDisabled(false);
          b.setButtonText(t("settings.testConnection"));
        }),
      )
      .addButton((b) =>
        b.setButtonText(t("settings.delete")).onClick(async () => {
          await p.setAiKey(pre.id, "");
          new Notice(t("settings.keyDeleted", { name: pre.name }));
          this.display();
        }),
      );
    // 保存状態（入力欄はキーを表示しないため、保存されているかをここで示す）
    const statusEl = containerEl.createDiv({ cls: "vocab-key-status" });
    const renderStatus = () => {
      const key = p.getAiKey(pre.id);
      const where = p.settings.geminiKeyStorage === "data" || !p.hasSecretStorage() ? t("settings.whereData") : t("settings.whereDevice");
      const ready = !!p.aiConfig();
      statusEl.className = "vocab-key-status";
      if (key) {
        statusEl.addClass(ready ? "is-ok" : "is-lost");
        statusEl.setText(
          ready
            ? t("settings.statusSaved", { last4: key.slice(-4), where })
            : t("settings.statusUnusable", {
                last4: key.slice(-4),
                missing: t(pre.format === "openai" ? "settings.missingUrlOrModel" : "settings.missingModel"),
              }),
        );
      } else if (p.aiKeyLost(pre.id)) {
        statusEl.addClass("is-lost");
        statusEl.setText(t("settings.statusLost", { last4: p.settings.aiKeyHint[pre.id] }));
      } else if (ready) {
        statusEl.addClass("is-ok");
        statusEl.setText(t("settings.statusNoKey"));
      } else statusEl.setText(t("settings.statusNone"));
    };
    renderStatus();

    if (p.hasSecretStorage()) {
      new Setting(containerEl)
        .setName(t("settings.keyStorage"))
        .setDesc(t("settings.keyStorageDesc"))
        .addDropdown((d) =>
          d
            .addOption("secret", t("settings.keyStorageSecret"))
            .addOption("data", t("settings.keyStorageData"))
            .setValue(p.settings.geminiKeyStorage)
            .onChange(async (v) => {
              await p.setKeyStorage(v as "secret" | "data");
              renderStatus();
            }),
        );
    }
    new Setting(containerEl).setName(t("settings.maxTranslate")).setDesc(t("settings.maxTranslateDesc")).addSlider((s) =>
      s
        .setLimits(3, 30, 1)
        .setValue(p.settings.maxTranslate)
        .setDynamicTooltip()
        .onChange(async (v) => {
          p.settings.maxTranslate = v;
          await p.saveSettings();
        }),
    );

    new Setting(containerEl).setName(t("settings.headingCandidates")).setHeading();
    new Setting(containerEl).setName(t("settings.defaultChecked")).addSlider((s) =>
      s
        .setLimits(1, 10, 1)
        .setValue(p.settings.defaultCheckedPerPos)
        .setDynamicTooltip()
        .onChange(async (v) => {
          p.settings.defaultCheckedPerPos = v;
          await p.saveSettings();
        }),
    );

    new Setting(containerEl).setName(t("settings.headingSuggest")).setHeading();
    new Setting(containerEl).setName(t("settings.onlineSuggest")).setDesc(t("settings.onlineSuggestDesc")).addToggle((tg) =>
      tg.setValue(p.settings.onlineSuggest).onChange(async (v) => {
        p.settings.onlineSuggest = v;
        await p.saveSettings();
      }),
    );
    new Setting(containerEl).setName(t("settings.datamuseKey")).setDesc(t("settings.datamuseKeyDesc")).addText((text) => {
      text.inputEl.type = "password";
      text.setPlaceholder(p.getDatamuseKey() ? t("settings.datamuseSet") : t("settings.datamuseUnset"));
      text.onChange(async (v) => {
        await p.setDatamuseKey(v.trim());
      });
    });

    this.renderDecks(containerEl);

    new Setting(containerEl).setName(t("settings.headingStudy")).setHeading();
    new Setting(containerEl).setName(t("settings.newPerDay")).addText((text) => {
      text.inputEl.type = "number";
      text.setValue(String(p.settings.newPerDay)).onChange(async (v) => {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) {
          p.settings.newPerDay = Math.floor(n);
          await p.saveSettings();
        }
      });
    });
    new Setting(containerEl)
      .setName(t("settings.reviewLimit"))
      .setDesc(t("settings.reviewLimitDesc"))
      .addText((text) => {
        text.inputEl.type = "number";
        text.setValue(String(p.settings.reviewLimit)).onChange(async (v) => {
          const n = Number(v);
          if (Number.isFinite(n) && n >= 0) {
            p.settings.reviewLimit = Math.floor(n);
            await p.saveSettings();
          }
        });
      });
    new Setting(containerEl).setName(t("settings.retention")).setDesc(t("settings.retentionDesc")).addSlider((s) =>
      s
        .setLimits(0.7, 0.97, 0.01)
        .setValue(p.settings.desiredRetention)
        .setDynamicTooltip()
        .onChange(async (v) => {
          p.settings.desiredRetention = v;
          await p.saveSettings();
          p.reviews.invalidate();
        }),
    );
    new Setting(containerEl)
      .setName(t("settings.quizFormat"))
      .setDesc(t("settings.quizFormatDesc"))
      .addDropdown((d) =>
        d
          .addOption("word", t("settings.quizWord"))
          .addOption("example", t("settings.quizExample"))
          .setValue(p.settings.exampleQuiz ? "example" : "word")
          .onChange(async (v) => {
            p.settings.exampleQuiz = v === "example";
            await p.saveSettings();
            this.display();
          }),
      );
    const missing = p.missingExampleCount();
    new Setting(containerEl)
      .setName(t("settings.generateExamples"))
      .setDesc(t("settings.generateExamplesDesc", { missing, calls: Math.ceil(missing / 10), folder: p.settings.folder }))
      .addButton((b) =>
        b
          .setButtonText(t("settings.generate"))
          .setDisabled(!missing)
          .onClick(async () => {
            b.setDisabled(true);
            await p.generateAllExamples();
            this.display();
          }),
      );
    new Setting(containerEl)
      .setName(t("settings.showExampleOnFront"))
      .setDesc(t("settings.showExampleOnFrontDesc"))
      .addToggle((tg) =>
        tg.setValue(p.settings.showExampleOnFront).onChange(async (v) => {
          p.settings.showExampleOnFront = v;
          await p.saveSettings();
        }),
      );

    new Setting(containerEl).setName(t("settings.deviceId")).setDesc(t("settings.deviceIdDesc", { folder: p.settings.folder, id: p.deviceId }));
  }
}
