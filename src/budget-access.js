let signingKeys;
let refreshAfter = 0;

function decode(segment) {
  return Uint8Array.from(atob(segment.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
}

async function keysFor(issuer) {
  if (!signingKeys || Date.now() >= refreshAfter) {
    signingKeys = fetch(issuer + "/cdn-cgi/access/certs", {
      redirect: "error", signal: AbortSignal.timeout(5000),
    }).then(async response => {
      if (!response.ok) throw new Error("Access signing keys unavailable");
      return (await response.json()).keys;
    }).catch(error => {
      signingKeys = undefined;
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
