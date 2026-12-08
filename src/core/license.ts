// Pro ライセンスキーの検証（オフライン）。キーは作者の秘密鍵で署名され、ここでは公開鍵で確かめるだけ。
// 形式: VSRS1.<base64url(JSON)>.<base64url(ECDSA P-256 署名, r||s)>

export const LICENSE_PUBLIC_KEY: JsonWebKey = {
  kty: "EC",
  crv: "P-256",
  x: "jldxBF9ubcz6fRgWZndesK6ngJAJP-5Hp9dMkDjRD7Q",
  y: "WcK0VGSEv7dVJeLLEMe3GptKy93mX9Cq3-gIJU9nMCw",
};

/** Pro の購入ページ。空のあいだは「準備中」と表示する */
export const PRO_URL = "";

export interface LicensePayload {
  v: number;
  plan: string;
  id: string;
  iat: string;
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 有効なら中身を返し、無効（形式違い・署名不一致・改ざん）なら null */
export async function verifyLicense(key: string, publicKey: JsonWebKey = LICENSE_PUBLIC_KEY): Promise<LicensePayload | null> {
  const parts = key.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "VSRS1") return null;
  try {
    const payload = fromB64url(parts[1]);
    const sig = fromB64url(parts[2]);
    const subtle = typeof crypto === "undefined" ? undefined : crypto.subtle;
    if (!subtle) return null;
    const pub = await subtle.importKey("jwk", publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, sig, payload);
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(payload)) as LicensePayload;
    return data && data.plan === "pro" && typeof data.id === "string" ? data : null;
  } catch {
    return null;
  }
}
