// 単語ノートに保存するデータ構造。Obsidian APIに依存しない純粋な型定義。

export const SCHEMA_VERSION = 1;

/** api: 辞書API由来 / ai: AIが生成した語義（辞書に無い場合のみ） / manual: ユーザー追加 */
export type SenseSource = "api" | "ai" | "manual";

export interface SourceInfo {
  provider: string;
  url?: string;
  license?: string;
  fetched_at?: string;
  /** 日本語訳の取得元（旧バージョンのAI翻訳データ互換用） */
  translated_by?: string;
}

export interface Sense {
  id: string;
  pos: string;
  meaning_ja: string;
  definition_en?: string;
  example_en?: string;
  example_ja?: string;
  source: SenseSource;
  source_info?: SourceInfo;
  user_note?: string;
  /** API取得語義をユーザーが編集したら true。再取得でも一切変更しない */
  edited?: boolean;
  /** 編集前の辞書の訳（再取得時の照合用） */
  orig_meaning_ja?: string;
  card_id: string;
  /** true ならフラッシュカードの対象外 */
  suspended?: boolean;
  created_at: string;
  updated_at: string;
}

export interface WordContext {
  id: string;
  sentence: string;
  translation?: string;
  note?: string;
  category?: string;
  registered_at: string;
}

export interface WordData {
  schema: number;
  word: string;
  normalized_word: string;
  pronunciation?: string;
  audio?: string;
  forms?: string[];
  /** 旧版のカテゴリ。読み込んだノートに残っていれば保持するだけで、表示や編集はしない */
  categories?: string[];
  /** 単語帳の番号（1始まり）。無ければ 1 */
  deck?: number;
  note?: string;
  senses: Sense[];
  contexts: WordContext[];
  created_at: string;
  updated_at: string;
  api_fetched_at?: string;
}

/** 保存前の語義候補（辞書・AI・手入力） */
export interface SenseCandidate {
  pos: string;
  meaning_ja: string;
  definition_en?: string;
  example_en?: string;
  example_ja?: string;
  source: SenseSource;
  source_info?: SourceInfo;
  user_note?: string;
  /** 辞書から取得した時点の訳（保存前に書き換えられた場合の照合用） */
  orig_meaning_ja?: string;
}

export interface DictionaryResult {
  word: string;
  pronunciation?: string;
  audio?: string;
  candidates: SenseCandidate[];
  sourceUrls: string[];
  license?: string;
}
