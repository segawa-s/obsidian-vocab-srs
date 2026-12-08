// Pro ライセンスキーの鍵生成と発行（作者用）。秘密鍵はリポジトリの外に置くこと。
//   node scripts/license.mjs keygen <秘密鍵の保存先.jwk>   → 公開鍵 JWK を表示（src/core/license.ts に貼る）
//   node scripts/license.mjs issue <秘密鍵.jwk> <注文ID>   → ライセンスキーを表示
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const { subtle } = globalThis.crypto;
const ALG = { name: "ECDSA", namedCurve: "P-256" };
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

const [cmd, file, id] = process.argv.slice(2);
if (cmd === "keygen" && file) {
  if (existsSync(file)) throw new Error(`already exists: ${file}`);
  const pair = await subtle.generateKey(ALG, true, ["sign", "verify"]);
  writeFileSync(file, JSON.stringify(await subtle.exportKey("jwk", pair.privateKey)));
  const pub = await subtle.exportKey("jwk", pair.publicKey);
  console.log(JSON.stringify({ kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y }));
} else if (cmd === "issue" && file && id) {
  const key = await subtle.importKey("jwk", JSON.parse(readFileSync(file, "utf8")), ALG, false, ["sign"]);
  const payload = new TextEncoder().encode(JSON.stringify({ v: 1, plan: "pro", id, iat: new Date().toISOString().slice(0, 10) }));
  const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, payload);
  console.log(`VSRS1.${b64url(payload)}.${b64url(new Uint8Array(sig))}`);
} else {
  console.error("usage: node scripts/license.mjs keygen <private.jwk> | issue <private.jwk> <order-id>");
  process.exit(1);
}
