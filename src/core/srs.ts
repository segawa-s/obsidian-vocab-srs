// FSRS（ts-fsrs）による復習管理。
// 復習状態は「復習ログ（追記専用）」を時系列に再生して求める。ログは端末ごとの別ファイルに書くため、
// WindowsとiPhoneでオフライン中にそれぞれ復習しても、同期後は両方のログが合流して同じ状態になる。

import { t } from "../i18n";
import { Card, Grade, Rating, State, StrategyMode, createEmptyCard, fsrs, FSRS } from "ts-fsrs";
import { seededRandom, shuffle } from "./order";

export type RatingValue = 1 | 2 | 3 | 4;

export interface ReviewLogEntry {
  id: string;
  card: string;
  word: string;
  sense: string;
  rating: RatingValue;
  at: string;
  dev: string;
}

export interface CardState {
  card: Card;
  reviews: number;
  lapses: number;
  firstReview: Date;
  lastReview: Date;
}

export interface SrsOptions {
  desiredRetention: number;
  maximumInterval: number;
}

export const DEFAULT_SRS: SrsOptions = { desiredRetention: 0.9, maximumInterval: 36500 };

/**
 * 学習ステップ（新規・忘れたカードを同じ日にもう一度出す間隔）。
 * FSRS では1日未満の短いステップを1つにするのが推奨（ts-fsrs 既定の 1分→10分 だと、間違えた語がすぐ戻ってきて
 * 同じ語を何度も繰り返すことになる）。同じ日の復習は FSRS-6 が回数として考慮する。
 */
const LEARNING_STEPS = ["10m"] as const;
const RELEARNING_STEPS = ["10m"] as const;

/** fuzz の乱数シードに使うカードID（replay / previewIntervals の間だけ設定） */
let seedCardId = "";

export function makeScheduler(opts: SrsOptions = DEFAULT_SRS): FSRS {
  // fuzz（間隔を少し散らす）: 同じ日に覚えたカードが同じ日にまとめて戻ってくるのを防ぐ。
  // シードは「カードID・回数・復習前の難易度と安定度」だけから作るので、同じログからは
  // どの端末でも同じ結果になり、ボタンに出す予定日と実際の予定日も一致する。
  return fsrs({
    request_retention: opts.desiredRetention,
    maximum_interval: opts.maximumInterval,
    enable_fuzz: true,
    enable_short_term: true,
    learning_steps: LEARNING_STEPS,
    relearning_steps: RELEARNING_STEPS,
  }).useStrategy(StrategyMode.SEED, function () {
    const c = this.current;
    return `${seedCardId}_${c.reps}_${c.difficulty}_${c.stability}`;
  });
}

function withSeed<T>(cardId: string, fn: () => T): T {
  seedCardId = cardId;
  try {
    return fn();
  } finally {
    seedCardId = "";
  }
}

/** 今この瞬間に思い出せる確率（0〜1）。未学習は undefined */
export function retrievability(state: CardState | undefined, scheduler: FSRS, now: Date): number | undefined {
  if (!state) return undefined;
  return scheduler.get_retrievability(state.card, now, false);
}

export function parseLogLines(text: string): ReviewLogEntry[] {
  const out: ReviewLogEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim();
    if (!raw) continue;
    try {
      const e = JSON.parse(raw) as ReviewLogEntry;
      if (typeof e.id === "string" && typeof e.card === "string" && [1, 2, 3, 4].includes(e.rating) && !Number.isNaN(Date.parse(e.at))) out.push(e);
    } catch {
      // 同期途中などで壊れた行は無視（ファイルは書き換えない）
    }
  }
  return out;
}

export function serializeLog(e: ReviewLogEntry): string {
  return JSON.stringify(e) + "\n";
}

/** 全端末のログを重複除去・時系列順に再生して、カードごとの状態を得る */
export function replay(logs: ReviewLogEntry[], scheduler: FSRS): Map<string, CardState> {
  const uniq = new Map<string, ReviewLogEntry>();
  for (const l of logs) uniq.set(l.id, l);
  const sorted = [...uniq.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
  const states = new Map<string, CardState>();
  for (const l of sorted) {
    const at = new Date(l.at);
    const prev = states.get(l.card);
    const card = prev ? prev.card : createEmptyCard(at);
    const next = withSeed(l.card, () => scheduler.next(card, at, l.rating as Grade, (r) => r.card));
    states.set(l.card, {
      card: next,
      reviews: (prev?.reviews ?? 0) + 1,
      lapses: next.lapses,
      firstReview: prev?.firstReview ?? at,
      lastReview: at,
    });
  }
  return states;
}

/** 4段階それぞれの次回復習日時（ボタンに表示する） */
export function previewIntervals(state: CardState | undefined, scheduler: FSRS, now: Date, cardId = ""): Record<RatingValue, Date> {
  const card = state ? state.card : createEmptyCard(now);
  const p = withSeed(cardId, () => scheduler.repeat(card, now, (r) => r));
  return {
    1: p[Rating.Again].card.due,
    2: p[Rating.Hard].card.due,
    3: p[Rating.Good].card.due,
    4: p[Rating.Easy].card.due,
  };
}

export type Mastery = "new" | "learning" | "review" | "mastered";

/** 習得度の表示名（現在の言語） */
export function masteryLabel(m: Mastery): string {
  return t(`core.mastery.${m}`);
}

/** 旧来の参照用。プロパティを読むたびに現在の言語の表示名を返す（Object.keys も使える） */
export const MASTERY_LABEL: Readonly<Record<Mastery, string>> = Object.defineProperties({} as Record<Mastery, string>, {
  new: { get: () => masteryLabel("new"), enumerable: true },
  learning: { get: () => masteryLabel("learning"), enumerable: true },
  review: { get: () => masteryLabel("review"), enumerable: true },
  mastered: { get: () => masteryLabel("mastered"), enumerable: true },
});

/** 安定度30日以上の復習カードを「習得済」とみなす */
export function masteryOf(state: CardState | undefined): Mastery {
  if (!state) return "new";
  const c = state.card;
  if (c.state === State.Learning || c.state === State.Relearning) return "learning";
  return c.stability >= 30 ? "mastered" : "review";
}

const MASTERY_ORDER: Mastery[] = ["new", "learning", "review", "mastered"];

/** 複数カードを持つ単語の習得状況（最も遅れているカードに合わせる） */
export function wordMastery(list: Mastery[]): Mastery {
  if (list.length === 0) return "new";
  return list.reduce((a, b) => (MASTERY_ORDER.indexOf(a) <= MASTERY_ORDER.indexOf(b) ? a : b));
}

export function formatInterval(due: Date, now: Date): string {
  const min = Math.max(0, Math.round((due.getTime() - now.getTime()) / 60000));
  if (min < 60) return t("core.interval.min", { n: Math.max(1, min) });
  const h = Math.round(min / 60);
  if (h < 24) return t("core.interval.hour", { n: h });
  const d = Math.round(h / 24);
  if (d < 31) return t("core.interval.day", { n: d });
  const mo = Math.round(d / 30);
  if (mo < 12) return t("core.interval.month", { n: mo });
  return t("core.interval.year", { n: (d / 365).toFixed(1) });
}

export function localDateKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface CardRef {
  cardId: string;
  word: string;
  senseId: string;
  path: string;
}

export interface QueueResult {
  due: CardRef[];
  /** 1日の上限で明日以降に回した期限切れカードの数 */
  deferred: number;
  fresh: CardRef[];
  reviewedToday: number;
  newIntroducedToday: number;
}

/** 新規カードの選び方を差し替えられる（既定は日付シードのシャッフル。アルファベット順に偏らない） */
export type FreshPicker = (fresh: CardRef[], n: number) => CardRef[];

const defaultPicker =
  (now: Date): FreshPicker =>
  (fresh, n) =>
    shuffle(fresh, seededRandom(localDateKey(now))).slice(0, n);

export interface QueueOptions {
  /** 1日に復習するカード（新規以外）の上限。超えた分は翌日以降に回す。0 以下で無制限 */
  reviewLimit?: number;
  /** 思い出せる確率。指定すると、上限で絞るときに確率の高い順に残す */
  retrievability?: (st: CardState) => number;
}

/**
 * 今日の復習キュー。
 * - 学習ステップ中（分単位）のカードは常に含める
 * - 期限切れの復習カードは1日の上限まで。溜まっているときは「思い出せる確率が高い順」に選ぶ
 *   （FSRS のシミュレーションで、溜まった復習の消化に最も効率が良かった並べ方。忘れかけのカードは翌日以降に回る）
 * - 新規カードは「1日の新規数」と「復習上限の残り」の小さい方まで（復習が溜まっている日は新規を減らす）
 */
export function buildQueue(
  cards: CardRef[],
  states: Map<string, CardState>,
  now: Date,
  newPerDay: number,
  logs: ReviewLogEntry[],
  pickFresh: FreshPicker = defaultPicker(now),
  opts: QueueOptions = {},
): QueueResult {
  const today = localDateKey(now);
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);
  const learning: { ref: CardRef; due: number }[] = [];
  const due: { ref: CardRef; due: number; r: number }[] = [];
  const fresh: CardRef[] = [];
  let newIntroducedToday = 0;
  for (const ref of cards) {
    const st = states.get(ref.cardId);
    if (!st) fresh.push(ref);
    else {
      if (localDateKey(st.firstReview) === today) newIntroducedToday++;
      // 学習ステップ中（分単位）のカードは今の時刻、通常は今日中を期限とみなす
      if (st.card.state === State.Review) {
        if (st.card.due.getTime() <= endOfDay.getTime()) due.push({ ref, due: st.card.due.getTime(), r: opts.retrievability?.(st) ?? 0 });
      } else if (st.card.due.getTime() <= now.getTime()) learning.push({ ref, due: st.card.due.getTime() });
    }
  }
  learning.sort((a, b) => a.due - b.due);
  due.sort((a, b) => (opts.retrievability ? b.r - a.r : 0) || a.due - b.due);
  // 今日の記録は、この出題対象（選択中の単語帳）のカードのものだけ数える
  const ids = new Set(cards.map((c) => c.cardId));
  const todays = logs.filter((l) => ids.has(l.card) && localDateKey(new Date(l.at)) === today);
  const reviewedToday = new Set(todays.map((l) => l.id)).size;
  let newAllowed = Math.max(0, newPerDay - newIntroducedToday);
  let take = due.length;
  const limit = opts.reviewLimit ?? 0;
  if (limit > 0) {
    // 今日すでに復習した（今日初めてではない）カード数を上限から引く
    const reviewedCards = new Set(todays.filter((l) => localDateKey(states.get(l.card)?.firstReview ?? now) !== today).map((l) => l.card)).size;
    const left = Math.max(0, limit - reviewedCards);
    take = Math.min(due.length, left);
    newAllowed = Math.min(newAllowed, Math.max(0, left - take));
  }
  return {
    due: [...learning, ...due.slice(0, take)].map((d) => d.ref),
    deferred: due.length - take,
    fresh: pickFresh(fresh, newAllowed),
    reviewedToday,
    newIntroducedToday,
  };
}
