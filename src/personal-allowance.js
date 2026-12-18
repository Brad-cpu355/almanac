import { verifiedAccessEmail } from "./budget-access.js";

export const allowancePath = "/api/personal-allowance";
const stockholm = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit",
});

function reply(data, status = 200) {
  return Response.json(data, { status, headers: {
    "Cache-Control": "private, no-store, max-age=0",
    "CDN-Cache-Control": "no-store",
    "Cloudflare-CDN-Cache-Control": "no-store",
    "Vary": "Cookie, Cf-Access-Jwt-Assertion",
  } });
}

class InputError extends Error {}

function field(value, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new InputError("Invalid text field.");
  }
  return value.trim();
}

function money(value, min = -1_000_000_000) {
  if (!Number.isInteger(value) || value < min || value > 1_000_000_000) {
    throw new InputError("Enter a valid integer amount in öre.");
  }
  return value;
}

function bookedDate(value) {
  const date = field(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date) {
    throw new InputError("Enter a valid booking date (YYYY-MM-DD).");
  }
  return date;
}

export async function handlePersonalAllowance(request, env, url, allowedOwner) {
  const brad = env.ALLOWANCE_BRAD_EMAIL?.trim().toLowerCase();
  const lotta = env.ALLOWANCE_LOTTA_EMAIL?.trim().toLowerCase();
  if (!brad || !lotta || brad === lotta || !env.VAULT_ACCESS_ISSUER || !env.VAULT_ACCESS_AUDIENCE) {
    return reply({ error: "Personal allowance is unavailable." }, 503);
  }

  const email = (await verifiedAccessEmail(request, env.VAULT_ACCESS_ISSUER,
    env.VAULT_ACCESS_AUDIENCE))?.trim().toLowerCase();
  if (!email) return reply({ error: "Sign in to view your allowance." }, 401);
  const owner = email === brad ? "brad" : email === lotta ? "lotta" : null;
  if (!owner || (allowedOwner && owner !== allowedOwner)) return reply({ error: "Personal allowance is unavailable for this login." }, 403);

  // The client may use this marker to reject a stale view or mutation after a login switch.
  // Authorization and the bound database owner always come from the verified token.
  const identity = owner;
  const query = (sql, ...args) => env.DB.prepare(sql).bind(owner, ...args);
  const route = url.pathname.slice(allowancePath.length);
  const plannerBudget = owner === "brad" && env.BRAD_ALLOWANCE_INTEGRATION === "true";
  try {
    if (request.method === "GET") {
      if (route === "") return reply({ identity, ...await withPlannerBudget(await summary(query), env, plannerBudget) });
      if (route === "/manage") {
        const offset = Number(url.searchParams.get("offset") ?? 0);
        if (!Number.isSafeInteger(offset) || offset < 0) throw new InputError("Invalid page offset.");
        const data = await listData(env.DB, query, offset, url.searchParams.get("all") === "1");
        data.summary = await withPlannerBudget(data.summary, env, plannerBudget);
        return reply({ identity, ...data });
      }
      return reply({ error: "Unknown allowance route." }, 404);
    }
    if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);
    if (request.headers.get("Origin") !== url.origin ||
        request.headers.get("Content-Type")?.split(";", 1)[0].trim() !== "application/json") {
      return reply({ error: "Expected a same-origin JSON request." }, 403);
    }
    if (request.headers.get("X-Allowance-Identity") !== identity) {
      return reply({ error: "Reload your allowance before saving." }, 409);
    }
    if (plannerBudget && route === "/settings") {
      return reply({ error: "Brad's allowance is managed in the Financial Planner." }, 409);
    }
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > 1_000_000) {
      return reply({ error: "Request is too large." }, 413);
    }
    let body;
    try { body = JSON.parse(raw); } catch { throw new InputError("Invalid JSON."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new InputError("Invalid request.");
    return await mutate(env.DB, query, route, body);
  } catch (error) {
    if (error instanceof InputError) return reply({ error: error.message }, 400);
    return reply({ error: "Personal allowance is temporarily unavailable." }, 503);
  }
}

const allowanceRows = `
  WITH viewer(owner, cycle_start, cycle_end) AS (VALUES (?, ?, ?)),
  transactions AS (
    SELECT t.*, (t.booked_on BETWEEN viewer.cycle_start AND viewer.cycle_end
      AND (t.amount_ore >= 0 OR COALESCE((SELECT r.include FROM allowance_rules r
        WHERE r.owner = t.owner AND instr(t.search_text, r.pattern) > 0
        ORDER BY length(r.pattern) DESC, r.pattern ASC LIMIT 1), 1) = 1)) AS counted
    FROM allowance_transactions t JOIN viewer ON t.owner = viewer.owner
    WHERE t.removed = 0
  )`;

export function allowancePeriod(now = new Date()) {
  const localDate = stockholm.format(now);
  const [year, month, day] = localDate.split("-").map(Number);
  const startMonth = day >= 25 ? month - 1 : month - 2;
  const dateKey = (monthIndex, date) => new Date(Date.UTC(year, monthIndex, date)).toISOString().slice(0, 10);
  return {
    month: localDate.slice(0, 7),
    cycleStart: dateKey(startMonth, 25),
    cycleEnd: dateKey(startMonth + 1, 24),
  };
}

function summaryQuery(query, period) {
  return query(`${allowanceRows}
    SELECT
      (SELECT monthly_ore FROM allowance_settings WHERE owner = viewer.owner) AS monthlyOre,
      COALESCE((SELECT SUM(-amount_ore) FROM transactions WHERE counted = 1), 0) AS spentOre
    FROM viewer`, period.cycleStart, period.cycleEnd);
}

function balance(period, row) {
  return { ...period, ...row, remainingOre: row.monthlyOre === null ? null : row.monthlyOre - row.spentOre };
}

async function withPlannerBudget(summary, env, enabled) {
  if (!enabled) return summary;
  try {
    const budget = await env.BUDGET_BILLS.bradAllowanceBudget(summary.cycleStart);
    if (budget?.cycleStart === summary.cycleStart && budget.cycleEnd === summary.cycleEnd &&
        Number.isSafeInteger(budget.budgetOre) && budget.budgetOre >= 0) {
      return { ...summary, monthlyOre: budget.budgetOre, remainingOre: budget.budgetOre - summary.spentOre, budgetSource: "planner" };
    }
  } catch { /* The local setting remains available while the planner is offline. */ }
  return { ...summary, budgetSource: "planner-unavailable" };
}

// Private service-binding summary. The identity is fixed to Brad, and the
// result contains no transaction records, descriptions, or account details.
export async function bradAllowanceSpending(db, cycleStart) {
  if (typeof cycleStart !== "string" || !/^\d{4}-\d{2}-25$/.test(cycleStart)) return null;
  const date = new Date(cycleStart + "T12:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== cycleStart) return null;
  const period = allowancePeriod(date);
  if (period.cycleStart !== cycleStart) return null;
  const row = await db.prepare(`${allowanceRows}
    SELECT COALESCE(SUM(CASE WHEN counted = 1 THEN -amount_ore ELSE 0 END), 0) AS spentOre,
      COUNT(CASE WHEN booked_on BETWEEN ? AND ? THEN 1 END) AS transactionCount
    FROM transactions`).bind("brad", period.cycleStart, period.cycleEnd, period.cycleStart, period.cycleEnd).first();
  return { cycleStart: period.cycleStart, cycleEnd: period.cycleEnd, spentOre: row.spentOre, transactionCount: row.transactionCount };
}

async function summary(query) {
  const period = allowancePeriod();
  return balance(period, await summaryQuery(query, period).first());
}

async function listData(db, query, offset, all) {
  const period = allowancePeriod();
  const [current, accounts, rules, transactions, imports] = await db.batch([
    summaryQuery(query, period),
    query("SELECT id, name FROM allowance_accounts WHERE owner = ? ORDER BY name, id"),
    query("SELECT pattern, include FROM allowance_rules WHERE owner = ? ORDER BY pattern"),
    query(`${allowanceRows} SELECT account_id AS accountId, source_id AS sourceId, booked_on AS bookedOn,
      description, amount_ore AS amountOre, counted FROM transactions WHERE counted = 1 OR ?
      ORDER BY booked_on DESC, account_id, source_id LIMIT 200 OFFSET ?`,
      period.cycleStart, period.cycleEnd, Number(all), offset),
    query(`SELECT id, account_id AS accountId, imported_at AS importedAt, submitted, inserted
      FROM allowance_imports WHERE owner = ? ORDER BY imported_at DESC, id LIMIT 50`),
  ]);
  return { summary: balance(period, current.results[0]), accounts: accounts.results,
    rules: rules.results, transactions: transactions.results, imports: imports.results };
}

async function mutate(db, query, route, body) {
  switch (route) {
    case "/accounts":
      await query("INSERT INTO allowance_accounts (owner, id, name) VALUES (?, ?, ?)",
        crypto.randomUUID(), field(body.name, 120)).run();
      break;
    case "/settings":
      await query(`INSERT INTO allowance_settings (owner, monthly_ore) VALUES (?, ?)
        ON CONFLICT (owner) DO UPDATE SET monthly_ore = excluded.monthly_ore`, money(body.monthlyOre, 0)).run();
      break;
    case "/rules": {
      const pattern = field(body.pattern, 160).toLowerCase();
      if (body.remove === true) {
        await query("DELETE FROM allowance_rules WHERE owner = ? AND pattern = ?", pattern).run();
      } else {
        if (typeof body.include !== "boolean") throw new InputError("Choose whether the rule includes spending.");
        await query(`INSERT INTO allowance_rules (owner, pattern, include) VALUES (?, ?, ?)
          ON CONFLICT (owner, pattern) DO UPDATE SET include = excluded.include`, pattern, Number(body.include)).run();
      }
      break;
    }
    case "/transactions/remove": {
      const result = await query(`UPDATE allowance_transactions SET removed = 1
        WHERE owner = ? AND account_id = ? AND source_id = ? AND removed = 0`,
        field(body.accountId, 120), field(body.sourceId, 200)).run();
      if (!result.meta.changes) return reply({ error: "Transaction not found." }, 404);
      break;
    }
    case "/imports":
      return importTransactions(db, query, body);
    default:
      return reply({ error: "Unknown allowance route." }, 404);
  }
  return reply({ ok: true });
}

async function importTransactions(db, query, body) {
  const accountId = field(body.accountId, 120);
  if (!Array.isArray(body.transactions) || !body.transactions.length || body.transactions.length > 500) {
    throw new InputError("Import between 1 and 500 transactions per file.");
  }
  const transactions = body.transactions.map(row => {
    if (!row || typeof row !== "object") throw new InputError("Invalid transaction.");
    const description = field(row.description, 500);
    return [field(row.sourceId, 200), bookedDate(row.bookedOn), description,
      description.toLowerCase(), money(row.amountOre)];
  });
  const account = await query("SELECT id FROM allowance_accounts WHERE owner = ? AND id = ?", accountId).first();
  if (!account) return reply({ error: "Account not found." }, 404);

  const id = crypto.randomUUID();
  const [, , result] = await db.batch([
    query(`INSERT INTO allowance_imports (owner, account_id, id, imported_at, submitted)
      VALUES (?, ?, ?, ?, ?)`, accountId, id, new Date().toISOString(), transactions.length),
    query(`INSERT INTO allowance_transactions
        (owner, account_id, import_id, source_id, booked_on, description, search_text, amount_ore)
      SELECT ?, ?, ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'),
        json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]')
      FROM json_each(?) WHERE true
      ON CONFLICT (owner, account_id, source_id) DO NOTHING`, accountId, id, JSON.stringify(transactions)),
    query(`UPDATE allowance_imports AS i SET inserted = (SELECT COUNT(*) FROM allowance_transactions t
        WHERE t.owner = i.owner AND t.account_id = i.account_id AND t.import_id = i.id)
      WHERE i.owner = ? AND i.account_id = ? AND i.id = ? RETURNING inserted`, accountId, id),
  ]);
  return reply({ imported: result.results[0].inserted, submitted: transactions.length }, 201);
}
