// 単語の難易度（CEFR）。CEFR-J / Octanove の表にある語はそのレベル、無い語は頻度レベルから推定する。

export const CEFR_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type CefrLevel = (typeof CEFR_LEVELS)[number];

export interface CefrResult {
  level: CefrLevel;
  /** true = 表に無いので頻度などから推定した */
  estimated: boolean;
}

// 熟語で無視する語（機能語・プレースホルダ）
const IGNORE = new Set(
  "a an the to of in on at for with by from be is are am was were do does did doing done one's oneself someone something sb sth x y ~ that this it and or not as".split(" "),
);

/**
 * 頻度レベル（SCOWL 10/20/35/40 → 0〜3、リスト外 = undefined）から推定する CEFR。
 * CEFR-J（A1〜B2 の中核語彙）と Octanove（C1/C2）のどちらにも無い語なので、表にある語より一段難しく見積もる。
 * 根拠: 表にある語の SCOWL レベル別の分布（10: A1〜B1 中心、20: B1〜B2、35: B2〜C1、40: C1〜C2）。
 */
const FROM_FREQ: CefrLevel[] = ["B1", "B2", "C1", "C2"];

export class CefrIndex {
  private table = new Map<string, Map<string, CefrLevel>>();

  constructor(data: string) {
    for (const line of data.split("\n")) {
      const [word, rest] = line.split("\t");
      if (!word || !rest) continue;
      const m = new Map<string, CefrLevel>();
      for (const part of rest.split(";")) {
        const [pos, lv] = part.split("=");
        if ((CEFR_LEVELS as readonly string[]).includes(lv)) m.set(pos, lv as CefrLevel);
      }
      this.table.set(word, m);
    }
  }

  /** 表にある語のレベル。品詞が一致すればその品詞の値、無ければその語の最も易しいレベル */
  lookup(word: string, pos?: string): CefrLevel | undefined {
    const m = this.table.get(word.trim().toLowerCase());
    if (!m || !m.size) return undefined;
    const p = pos?.toLowerCase();
    if (p && m.has(p)) return m.get(p);
    return [...m.values()].sort(cmp)[0];
  }

  /**
   * 難易度を返す。熟語は含まれる語のうち最も難しい語で推定する。
   * @param freqLevel 単語ごとの頻度レベル（0 が最も一般的、リスト外は undefined）
   */
  levelOf(word: string, pos: string | undefined, freqLevel: (w: string) => number | undefined): CefrResult {
    const exact = this.lookup(word, pos);
    if (exact) return { level: exact, estimated: false };
    const tokens = word
      .toLowerCase()
      .split(/[\s~?!,.]+/)
      .filter((t) => t && !IGNORE.has(t));
    if (!tokens.length) return { level: "A2", estimated: true };
    const single = (t: string): CefrLevel => {
      const hit = this.lookup(t);
      if (hit) return hit;
      const f = freqLevel(t);
      return f === undefined ? "C2" : FROM_FREQ[Math.min(f, FROM_FREQ.length - 1)];
    };
    const sorted = tokens.map(single).sort(cmp);
    const level = sorted[sorted.length - 1];
    return { level, estimated: true };
  }
}

function cmp(a: CefrLevel, b: CefrLevel): number {
  return CEFR_LEVELS.indexOf(a) - CEFR_LEVELS.indexOf(b);
}
