const monthPattern = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/;
const respond = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function energyUsage(request, db, owner) {
  const { method } = request;
  if (method !== "GET" && method !== "PUT") return respond({ error: "Method not allowed." }, 405);

  let readings;
  if (method === "PUT") {
    if (request.headers.get("Origin") !== new URL(request.url).origin) {
      return respond({ error: "Invalid request origin." }, 403);
    }
    const body = await request.json().catch(() => null);
    const input = body?.readings;
    readings = input && typeof input === "object" && !Array.isArray(input) ? Object.entries(input) : [];
    if (!readings.length || readings.some(([month, kwh]) =>
      !monthPattern.test(month) || typeof kwh !== "number" || !Number.isFinite(kwh) || kwh < 0)) {
      return respond({ error: "Provide dated monthly readings in kWh." }, 400);
    }
  }

  await db.prepare(`CREATE TABLE IF NOT EXISTS energy_usage (
    owner TEXT NOT NULL, month TEXT NOT NULL, kwh REAL NOT NULL CHECK (kwh >= 0),
    PRIMARY KEY (owner, month)
  )`).run();
  if (readings) {
    await db.prepare(`INSERT INTO energy_usage (owner, month, kwh)
      SELECT ?, key, value FROM json_each(?) WHERE true
      ON CONFLICT (owner, month) DO UPDATE SET kwh = excluded.kwh`)
      .bind(owner, JSON.stringify(Object.fromEntries(readings))).run();
  }

  const { results } = await db.prepare("SELECT month, kwh FROM energy_usage WHERE owner=? ORDER BY month")
    .bind(owner).all();
  return respond({ readings: Object.fromEntries(results.map(({ month, kwh }) => [month, kwh])) });
}
