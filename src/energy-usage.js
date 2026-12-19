import { ensureDashboardRecords, saveDashboardRecord } from "./energy-dashboard-records.js";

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
  await ensureDashboardRecords(db);
  const { results } = await db.prepare(`
    WITH candidates AS (
      SELECT month, kwh, 0 AS priority FROM energy_usage WHERE owner=?
      UNION ALL SELECT month, json_extract(body, '$.kwh'), 1 FROM energy_dashboard_records WHERE owner=? AND category='bill'
      UNION ALL SELECT month, kwh, 2 FROM energy_usage_pc WHERE owner=?
    ), ranked AS (
      SELECT month, kwh, ROW_NUMBER() OVER (PARTITION BY month ORDER BY priority DESC) AS rank FROM candidates
    )
    SELECT month, kwh FROM ranked WHERE rank=1 ORDER BY month
  `).bind(owner, owner, owner).all();
  return respond({ readings: Object.fromEntries(results.map(({ month, kwh }) => [month, kwh])) });
}

const decode = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
const base64 = /^[A-Za-z0-9+/]+={0,2}$/;

export async function deviceEnergyUsage(request, db, owners, expectedKey = publicKey) {
  if (request.method !== "POST") return respond({ error: "Method not allowed." }, 405);
  const payload = request.headers.get("X-Home-Energy-Reading");
  const signature = request.headers.get("X-Home-Energy-Signature");
  if (!payload || payload.length > 1024 || !base64.test(payload) ||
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
  const [owner] = accounts;
  if (operation === "bill" || operation === "heating" || operation === "allocation" || operation === "device" || operation === "device-profile" || operation === "device-archive" || operation === "elpatron") {
    const record = await saveDashboardRecord(db, owner, reading);
    if (!record) return respond({ error: "Invalid monthly dashboard record." }, 400);
    if (!record.saved) return respond({ error: "A newer record is already saved." }, 409);
    return respond(record);
  }
  if ((operation !== "save" && operation !== "fill-missing") ||
      !monthPattern.test(month) || !Number.isFinite(kwh) || kwh < 0) {
    return respond({ error: "Enter a month and a non-negative kWh reading." }, 400);
  }
  await ensureUsage(db);
  if (operation === "fill-missing") {
    await ensureDashboardRecords(db);
    const result = await db.prepare(`
      INSERT INTO energy_usage (owner, month, kwh)
      SELECT ?1, ?2, ?3
      WHERE NOT EXISTS (SELECT 1 FROM energy_usage_pc WHERE owner=?1 AND month=?2)
        AND NOT EXISTS (
          SELECT 1 FROM energy_dashboard_records WHERE owner=?1 AND month=?2 AND category='bill'
        )
      ON CONFLICT (owner, month) DO NOTHING
    `).bind(owner, month, kwh).run();
    return respond({ month, kwh, saved: result.meta.changes === 1 });
  }
  const result = await db.prepare(`
    INSERT INTO energy_usage_pc (owner, month, kwh, issued_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (owner, month) DO UPDATE SET kwh=excluded.kwh, issued_at=excluded.issued_at
    WHERE excluded.issued_at > energy_usage_pc.issued_at
  `).bind(owner, month, kwh, issuedAt).run();
  if (result.meta.changes === 0) return respond({ error: "A newer reading is already saved." }, 409);
  return respond({ month, kwh });
}
