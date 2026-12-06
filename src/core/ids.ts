// 衝突しにくい短いID（語義 s-, カード c-, 文脈 x-, 復習ログ r-）

function randomPart(len: number): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  let s = "";
  for (const b of bytes) s += alphabet[b % 36];
  return s;
}

export function newId(prefix: "s" | "c" | "x" | "r" | "d"): string {
  return `${prefix}-${Date.now().toString(36)}${randomPart(6)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
