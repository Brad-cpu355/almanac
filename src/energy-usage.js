const monthPattern = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/;
const publicKey = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEkQsq9oCfQlKF5bMmEH/bQVSaEdTdD+XOUohwsaIGvURnXqlgSNUGZIyGuqMdJJnBrM/vgMcZwmMXxLkvW74UEA==';
const respond = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

async function ensureUsage(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS energy_usage (
      owner TEXT NOT NULL, month TEXT NOT NULL, kwh REAL NOT NULL,
      PRIMARY KEY (owner, month)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS energy_usage_pc (
      owner TEXT NOT NULL, month TEXT NOT NULL, kwh REAL NOT NULL CHECK (kwh >= 0),
      issued_at INTEGER NOT NULL, PRIMARY KEY (owner, month)
    )`)
  ]);
}

export async function energyUsage(request, db, owner) {
  if (request.method !== "GET") return respond({ error: "Use the PC updater to save readings." }, 405);
  await ensureUsage(db);
  const { results } = await db.prepare(`
    SELECT original.month, original.kwh FROM energy_usage original
    WHERE original.owner=? AND NOT EXISTS (
      SELECT 1 FROM energy_usage_pc pc WHERE pc.owner=original.owner AND pc.month=original.month
    )
    UNION ALL SELECT month, kwh FROM energy_usage_pc WHERE owner=?
    ORDER BY month
  `).bind(owner, owner).all();
  return respond({ readings: Object.fromEntries(results.map(({ month, kwh }) => [month, kwh])) });
}

const decode = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
const base64 = /^[A-Za-z0-9+/]+={0,2}$/;

export async function deviceEnergyUsage(request, db, owners, expectedKey = publicKey) {
  if (request.method !== "POST") return respond({ error: "Method not allowed." }, 405);
  const payload = request.headers.get("X-Home-Energy-Reading");
  const signature = request.headers.get("X-Home-Energy-Signature");
  if (!payload || payload.length > 256 || !base64.test(payload) ||
      signature?.length !== 88 || !base64.test(signature)) {
    return respond({ error: "This update requires the registered PC." }, 403);
  }
  let reading;
  try {
    const bytes = decode(payload);
    const key = await crypto.subtle.importKey("spki", decode(expectedKey),
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, decode(signature), bytes)) {
      return respond({ error: "This update requires the registered PC." }, 403);
    }
    reading = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return respond({ error: "This update requires the registered PC." }, 403);
  }

  const { operation, month, kwh, issuedAt } = reading ?? {};
  if (!Number.isSafeInteger(issuedAt) || Math.abs(Date.now() - issuedAt) > 120_000) {
    return respond({ error: "The request expired. Check your PC clock and try again." }, 400);
  }
  const accounts = new Set((owners ?? "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean));
  if (accounts.size !== 1) return respond({ error: "The Home Energy account is unavailable." }, 503);
  if (operation === "check") return respond({ ready: true });
  if (operation !== "save" || !monthPattern.test(month) || !Number.isFinite(kwh) || kwh < 0) {
    return respond({ error: "Enter a month and a non-negative kWh reading." }, 400);
  }
  const [owner] = accounts;
  await ensureUsage(db);
  const result = await db.prepare(`
    INSERT INTO energy_usage_pc (owner, month, kwh, issued_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (owner, month) DO UPDATE SET kwh=excluded.kwh, issued_at=excluded.issued_at
    WHERE excluded.issued_at > energy_usage_pc.issued_at
  `).bind(owner, month, kwh, issuedAt).run();
  if (result.meta.changes === 0) return respond({ error: "A newer reading is already saved." }, 409);
  return respond({ month, kwh });
}
