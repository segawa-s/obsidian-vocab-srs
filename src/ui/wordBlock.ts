// 単語ノート内の ```vocab ブロックを、読みやすいカード表示＋操作ボタンに描画する。

import { MarkdownPostProcessorContext, MarkdownRenderChild } from "obsidian";
import type VocabPlugin from "../main";
import { coerceWordData } from "../core/noteFormat";
import { WordData } from "../core/types";
import { MASTERY_LABEL, masteryOf } from "../core/srs";
import { fmtDate, iconButton, playAudio, renderExampleSentence, renderWordSummary } from "./common";
import { posLabel } from "../core/senses";
import { deckOf } from "../core/decks";
import { t } from "../i18n";

export function renderWordBlock(plugin: VocabPlugin, src: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
  let data: WordData;
  try {
    data = coerceWordData(JSON.parse(src));
  } catch (e) {
    const err = el.createDiv({ cls: "vocab-dup is-same" });
    err.setText(t("block.parseError", { error: (e as Error).message }));
    el.createEl("pre", { text: src });
    return;
  }
  const root = el.createDiv({ cls: "vocab-word-card" });
  const head = root.createDiv({ cls: "vocab-word-head" });
  head.createSpan({ cls: "vocab-word-title", text: data.word });
  if (data.pronunciation) head.createSpan({ cls: "vocab-muted", text: ` ${data.pronunciation}` });
  if (data.audio) iconButton(head, "volume-2", "", "vocab-icon-only", () => playAudio(data.audio!));
  const meta = [t("block.added", { date: fmtDate(data.created_at) }), plugin.decksVisible() ? t("block.deck", { name: plugin.deckLabel(deckOf(data)) }) : ""].filter((x) => x).join(t("common.metaSep"));
  root.createDiv({ cls: "vocab-meta", text: meta });

  renderWordSummary(root, data, { maxPerPos: 3 });
  if (data.note) root.createDiv({ cls: "vocab-muted", text: t("block.note", { note: data.note }) });

  // 復習で出る例文。作成中・作成後は自動で描き直すので、登録した直後にこのノートで確認できる
  if (plugin.settings.exampleQuiz) {
    const exBox = root.createDiv({ cls: "vocab-quiz-examples" });
    const draw = () => renderQuizExamples(plugin, exBox, data, ctx.sourcePath);
    draw();
    const child = new MarkdownRenderChild(exBox);
    child.registerEvent(plugin.examples.on("changed", draw));
    child.registerEvent(plugin.examples.on("pending", draw));
    ctx.addChild(child);
  }

  const states = plugin.reviews.states();
  const studied = data.senses.map((s) => states.get(s.card_id)).filter((x) => !!x);
  if (data.senses.length) {
    const det = root.createEl("details", { cls: "vocab-more" });
    det.createEl("summary", { text: t("block.progress", { studied: studied.length, total: data.senses.length }) });
    const ul = det.createEl("ul");
    for (const s of data.senses) {
      const st = states.get(s.card_id);
      const txt = s.suspended
        ? t("block.suspended")
        : st
          ? t("block.cardStatus", { mastery: MASTERY_LABEL[masteryOf(st)], reviews: st.reviews, lapses: st.lapses, due: fmtDate(st.card.due.toISOString()) })
          : t("block.notStudied");
      ul.createEl("li", { text: `${s.meaning_ja}: ${txt}` });
    }
  }

  const bar = root.createDiv({ cls: "vocab-tools" });
  const path = ctx.sourcePath;
  iconButton(bar, "pencil", t("block.edit"), "", () => plugin.openEditModal(path));
  iconButton(bar, "plus", t("block.addMore"), "", () => plugin.openAddModal({ word: data.normalized_word }));
}

function renderQuizExamples(plugin: VocabPlugin, box: HTMLElement, data: WordData, path: string): void {
  box.empty();
  const senses = data.senses.filter((s) => !s.suspended && s.meaning_ja.trim());
  if (!senses.length) return;
  box.createDiv({ cls: "vocab-pos", text: t("block.quizExamples") });
  const ol = box.createEl("ol", { cls: "vocab-quiz-example-list" });
  for (const s of senses) {
    const li = ol.createEl("li");
    const head = li.createDiv({ cls: "vocab-quiz-example-head" });
    head.createSpan({ cls: "vocab-meaning", text: s.meaning_ja });
    head.createSpan({ cls: "vocab-muted", text: ` ${posLabel(s.pos)}` });
    const ex = plugin.reviewExample(path, s.id);
    if (ex) {
      renderExampleSentence(li, ex, "vocab-quiz-example-en");
      if (ex.ja) li.createDiv({ cls: "vocab-muted", text: ex.ja });
    } else if (plugin.examples.isPending(s.id)) {
      li.createDiv({ cls: "vocab-quiz-example-wait", text: t("block.generating") });
    } else {
      li.createDiv({ cls: "vocab-muted", text: plugin.aiConfig() ? t("block.noneYetAi") : t("block.noneYetNoAi") });
    }
  }
}
