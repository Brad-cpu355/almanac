// Public Access keys fetched from the team's certificate endpoint on 2026-12-01.
// Use only during a short outage so retired keys are not trusted indefinitely.
const fallbackIssuer = "https://jolly-poetry-d8a7.cloudflareaccess.com";
const fallbackUntil = Date.parse("2026-12-08T00:00:00Z");
const fallbackKeys = [
  {
    "kid": "e3a98fd71c5068f3845b3a73af952db36f2e3c2f22a4d2cdd35c7245bf113699",
    "kty": "RSA",
    "n": "6Sd5VEkNgViZ_fGBxyBt_xPK1jhqMsaX5MzdOc-ePcZqE1sW-qFRSV8GJaQTbSLOpUlHJWdqOjYSNbQiEBfiEJtTd1Jw57P3m5l09tlMT2pTDsTZ23LQl5qqqMrohlNil7WExXO61uZhlX1QPQ2b84N8XbAcbk1mNl5VdcEMukLRMAP31ZTK64PcACaH1lzjfSf0WA8OcpApci8XXUHiVcakWrQlwpwFa7CCUAn--twzkpskrFKj_MAGOW-Jx_I_zcumTiipkhNODPn1D-45R12-BcerhKCZDWx85We7DyAgquR8A7UU1Hjc-7uhx18umnaUngkUCTP9lTBaGWoLOQ",
    "e": "AQAB"
  },
  {
    "kid": "b54422c6d0c093e2cb04db8df0c964325e3fb0a3495d7828c0076c77916fbf2b",
    "kty": "RSA",
    "n": "1fl7DKRmkLr8Hl_897JgZDwY6ZxQ48MUFy2sjhmOnFLfQk6p4eTstKwladM-v6qAyZeECNRlcMg_8u98C3kz0RvNrp1HbAy-2Z-tsUjJPamnvQTnIXGc3lsje9NWV2EG1SdtAyolcGctoG2_U5aVgKaf8_iMDZfsyZe21bAh3xqS3PIB4-omtSLx8t4V6XJ9o9quYrgPa9gpV7K8EbqqaSnuwQWGcZ5pps1_53xDtGo33qaxUyQ8lLajdv2jX9vlDAtxd5KCVUX2IEk-rB0G2sPVnPOL_0cW3TMOHc1SCdCZ7de13RKFSwQxrH1veVRP9ncihfE1PHowN4zlj9Lh7w",
    "e": "AQAB"
  }
];

let signingKeys;
let refreshAfter = 0;

function decode(segment) {
  return Uint8Array.from(atob(segment.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
}

async function keysFor(issuer) {
  if (!signingKeys || Date.now() >= refreshAfter) {
    signingKeys = fetch(issuer + "/cdn-cgi/access/certs", {
      redirect: "manual", signal: AbortSignal.timeout(10000),
    }).then(async response => {
      if (response.status >= 300 && response.status < 400) throw new Error("redirect-" + response.status);
      if (!response.ok) throw new Error("http-" + response.status);
      let payload;
      try { payload = await response.json(); } catch { throw new Error("invalid-json"); }
      const { keys } = payload;
      if (!Array.isArray(keys) || !keys.length) throw new Error("empty-keys");
      return keys;
    }).catch(error => {
      signingKeys = undefined;
      const detail = String(error.message || "unknown").replace(/https?:\/\/[^\s]+/g, "[url]").replace(/[\r\n]/g, " ").slice(0, 180);
      console.warn("Access certificate fetch failed", error.name, detail);
      if (issuer === fallbackIssuer && Date.now() < fallbackUntil) return fallbackKeys;
      throw error;
    });
    refreshAfter = Date.now() + 5 * 60 * 1000;
  }
  return signingKeys;
}

export async function verifiedAccessEmail(request, issuer, audience, report = () => {}) {
  const assertion = request.headers.get("Cf-Access-Jwt-Assertion");
  const cookie = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)CF_Authorization=([\w.-]+)/)?.[1];
  return await verifiedTokenEmail(assertion, issuer, audience, report) ||
    await verifiedTokenEmail(cookie, issuer, audience, report);
}

async function verifiedTokenEmail(token, issuer, audience, report) {
  if (!issuer || !audience) { report("configuration"); return null; }
  if (!token) { report("no-token"); return null; }
  if (token.length > 16000) { report("invalid-token"); return null; }
  let stage = "invalid-token";
  try {
    const [headerPart, claimsPart, signature, extra] = token.split(".");
    if (!headerPart || !claimsPart || !signature || extra !== undefined) return null;
    const decoder = new TextDecoder();
    const header = JSON.parse(decoder.decode(decode(headerPart)));
    const claims = JSON.parse(decoder.decode(decode(claimsPart)));
    const now = Math.floor(Date.now() / 1000);
    if (header.alg !== "RS256" || typeof header.kid !== "string" ||
        claims.iss !== issuer || !Array.isArray(claims.aud) || !claims.aud.includes(audience) ||
        !Number.isFinite(claims.exp) || claims.exp <= now ||
        (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now)) ||
        typeof claims.email !== "string") { report("claims"); return null; }
    stage = "signing-keys";
    const jwk = (await keysFor(issuer)).find(key => key.kid === header.kid && key.kty === "RSA");
    if (!jwk) { report("unknown-signing-key"); return null; }
    stage = "signature";
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
    const signed = new TextEncoder().encode(headerPart + "." + claimsPart);
    if (await crypto.subtle.verify(algorithm, key, decode(signature), signed)) return claims.email;
    report("signature");
    return null;
  } catch {
    report(stage);
    return null;
  }
}
