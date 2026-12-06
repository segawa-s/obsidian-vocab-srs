// 単語の正規化。大文字小文字・全角・前後空白・曲がった引用符の差だけを吸収し、
// ハイフンやアポストロフィ自体は残す（re-cover と recover を誤って統合しないため）。

export function normalizeWord(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[‐-―]/g, "-")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** 入力として受け付ける英単語・熟語か（英字・空白・ハイフン・アポストロフィ・ピリオド、熟語用の ~ ? ! ,） */
export function isValidWordInput(input: string): boolean {
  const n = normalizeWord(input);
  return n.length > 0 && n.length <= 64 && /^[a-z~][a-z' .,~?!-]*$/.test(n);
}

const ILLEGAL_FILE_CHARS = /[\\/:*?"<>|#^[\]]/g;

/** 正規化語からファイル名（拡張子なし）を作る。Windows/iOSで使えない文字を除去 */
export function fileNameForWord(normalized: string): string {
  const base = normalized.replace(ILLEGAL_FILE_CHARS, "").replace(/\.+$/, "").trim();
  return base.length ? base : "word";
}
