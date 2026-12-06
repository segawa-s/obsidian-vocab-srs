// 復習セッションの出題順。
// - 新規カードは日付をシードにした乱数で選ぶ（ファイル名＝アルファベット順に偏らない。同じ日は同じ選択）
// - 易しい語と難しい語が半々になるように選び、交互に並べる
// - 同じ単語の別語義・同じ頭文字が連続しないようにする

/** 決定的な疑似乱数（mulberry32） */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(arr: T[], rnd: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 熟語の難易度判定で無視する語（機能語・プレースホルダ）
const IGNORE = new Set(
  "a an the to of in on at for with by from be is are am was were do does did doing done one's oneself someone something sb sth x y b ~ that this it and or not as about into up out off over".split(
    " ",
  ),
);

/**
 * 新規カード用の難易度（0=易しい〜1=難しい）。語彙リストの頻度レベル（一般的なほど低い）と語の長さで判定する。
 * レベル内の順位はアルファベット順なので使わない。熟語は含まれる語のうち最も難しい語で判定し、
 * リストに無い語は最も難しい扱い。
 */
export function wordDifficulty(word: string, levelOf: (w: string) => number | undefined, levelCount: number): number {
  const tokens = word
    .toLowerCase()
    .split(/[\s~?!,.]+/)
    .filter((t) => t && !IGNORE.has(t));
  if (!tokens.length) return 0.3;
  const levelScore = (t: string): number | undefined => {
    const lv = levelOf(t);
    if (lv !== undefined) return (lv + 1) / (levelCount + 1);
    // ハイフン語は各部分のうち難しい方で代用
    const parts = t.split("-").filter((p) => p);
    if (parts.length < 2) return undefined;
    const ps = parts.map((p) => levelOf(p));
    return ps.every((x) => x !== undefined) ? (Math.max(...ps) + 1) / (levelCount + 1) : undefined;
  };
  const score = (t: string): number => {
    const base = levelScore(t);
    if (base === undefined) return 1;
    // 同じレベル内では長い語ほどやや難しいとみなす（±0.1）
    return Math.min(1, Math.max(0, base + (0.1 * (Math.min(t.length, 14) - 7)) / 7));
  };
  return Math.max(...tokens.map(score));
}

export interface Scored<T> {
  item: T;
  /** 0=易しい〜1=難しい */
  score: number;
  /** 連続を避けるための単語キー */
  word: string;
}

/** 中央値で易しい組・難しい組に分け、それぞれシャッフルする */
function splitByDifficulty<T>(items: Scored<T>[], rnd: () => number): [Scored<T>[], Scored<T>[]] {
  // 同点同士が入力順（＝アルファベット順）のまま分かれないよう、先にシャッフルしてから安定ソート
  const sorted = shuffle(items, rnd).sort((a, b) => a.score - b.score);
  const mid = Math.ceil(sorted.length / 2);
  return [shuffle(sorted.slice(0, mid), rnd), shuffle(sorted.slice(mid), rnd)];
}

/** 新規カードを n 枚、易しい組と難しい組から交互に選ぶ */
export function pickBalanced<T>(items: Scored<T>[], n: number, rnd: () => number): Scored<T>[] {
  if (n <= 0) return [];
  if (items.length <= n) return items;
  const [easy, hard] = splitByDifficulty(items, rnd);
  const out: Scored<T>[] = [];
  const usedWords = new Set<string>();
  // 同じ単語の別語義は、同じ日にまとめて出さない（取れる候補が尽きたら許す）
  const take = (list: Scored<T>[], strict: boolean): boolean => {
    const i = list.findIndex((x) => !strict || !usedWords.has(x.word));
    if (i < 0) return false;
    const [x] = list.splice(i, 1);
    usedWords.add(x.word);
    out.push(x);
    return true;
  };
  let turn = 0;
  while (out.length < n && (easy.length || hard.length)) {
    const first = turn % 2 === 0 ? easy : hard;
    const second = first === easy ? hard : easy;
    if (!take(first, true) && !take(second, true) && !take(first, false)) take(second, false);
    turn++;
  }
  return out;
}

/**
 * 易しい・難しいを交互に並べる。直前と同じ単語・同じ頭文字は可能な限り避ける。
 */
export function interleave<T>(items: Scored<T>[], rnd: () => number): Scored<T>[] {
  const [easy, hard] = splitByDifficulty(items, rnd);
  const out: Scored<T>[] = [];
  const initial = (x: Scored<T>) => x.word.replace(/[^a-z]/g, "").charAt(0);
  const pick = (list: Scored<T>[], prev: Scored<T> | undefined): Scored<T> | undefined => {
    if (!list.length) return undefined;
    const ok = (x: Scored<T>, checkLetter: boolean) => !prev || (x.word !== prev.word && (!checkLetter || initial(x) !== initial(prev)));
    let i = list.findIndex((x) => ok(x, true));
    if (i < 0) i = list.findIndex((x) => ok(x, false));
    if (i < 0) return undefined;
    return list.splice(i, 1)[0];
  };
  let useHard = false;
  while (easy.length || hard.length) {
    const prev = out[out.length - 1];
    const primary = useHard ? hard : easy;
    const secondary = useHard ? easy : hard;
    const next = pick(primary, prev) ?? pick(secondary, prev) ?? (primary.length ? primary.shift()! : secondary.shift()!);
    out.push(next);
    useHard = !useHard;
  }
  return out;
}
