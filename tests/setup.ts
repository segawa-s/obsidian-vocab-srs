// テストは Node で動かすため、Obsidian（ブラウザ）にある window を用意する
if (typeof window === "undefined") (globalThis as unknown as { window: typeof globalThis }).window = globalThis;
