import { verifiedAccessEmail } from "./budget-access.js";

export const allowancePath = "/api/personal-allowance";
const stockholm = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit",
});
const budgetCategories = new Set(["allowance", "groceries", "restaurants", "fuel", "work-travel", "excluded"]);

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

function category(value) {
  if (!budgetCategories.has(value)) throw new InputError("Choose a valid budget category.");
  return value;
}

const isBillCategory = value => typeof value === "string" && /^bill:[\w.-]{1,100}$/.test(value);

function sharedCategory(value, owner) {
  const allowed = owner === "joint" ? ["groceries","restaurants","fuel","other","one-off","excluded"] : ["planned","excluded"];
  if (allowed.includes(value) || isBillCategory(value)) return value;
  throw new InputError("Choose a valid account budget category.");
}

function ruleKey(body) {
  const pattern = field(body?.pattern,160).toLowerCase();
  const direction = body.direction ?? "debit";
  if (direction !== "debit" && direction !== "credit") throw new InputError("Choose a purchase or credit rule.");
  const amountOre = body.amountOre == null ? null : money(body.amountOre,1);
  return {pattern,direction,amountOre};
}

function deleteRuleStatements(query,shared,{pattern,direction,amountOre}) {
  const amount = amountOre ?? -1;
  const group = query("DELETE FROM category_rule_groups WHERE owner=? AND pattern=? AND direction=? AND amount_ore=?",pattern,direction,amount);
  if (shared) return [query("DELETE FROM shared_category_rules WHERE owner=? AND pattern=? AND direction=? AND amount_ore=?",pattern,direction,amount),group];
  return [
    direction === "debit" && amountOre === null ? query("DELETE FROM allowance_category_rules WHERE owner=? AND pattern=?",pattern) :
      query("DELETE FROM allowance_category_specific_rules WHERE owner=? AND pattern=? AND direction=? AND amount_ore=?",pattern,direction,amount),
    query("DELETE FROM personal_planned_category_rules WHERE owner=? AND pattern=? AND direction=? AND amount_ore=?",pattern,direction,amount),
    group,
  ];
}

async function allowanceOwner(request, env, audience) {
  const brad = env.ALLOWANCE_BRAD_EMAIL?.trim().toLowerCase();
  const lotta = env.ALLOWANCE_LOTTA_EMAIL?.trim().toLowerCase();
  if (!brad || !lotta || brad === lotta || !env.VAULT_ACCESS_ISSUER || !audience) return { status: 503 };
  const email = (await verifiedAccessEmail(request, env.VAULT_ACCESS_ISSUER, audience))?.trim().toLowerCase();
  if (!email) return { status: 401 };
  const owner = email === brad ? "brad" : email === lotta ? "lotta" : null;
  return owner ? { owner } : { status: 403 };
}

export async function handlePersonalAllowance(request, env, url, allowedOwner) {
  const auth = await allowanceOwner(request, env, env.VAULT_ACCESS_AUDIENCE);
  if (auth.status) return reply({ error: auth.status === 401 ? "Sign in to view your allowance." : "Personal allowance is unavailable." }, auth.status);
  const owner = auth.owner;
  if (!owner || (allowedOwner && owner !== allowedOwner)) return reply({ error: "Personal allowance is unavailable for this login." }, 403);

  // The client may use this marker to reject a stale view or mutation after a login switch.
  // Authorization and the bound database owner always come from the verified token.
  const identity = owner;
  const query = (sql, ...args) => env.DB.prepare(sql).bind(owner, ...args);
  const route = url.pathname.slice(allowancePath.length);
  const moved = env.PLANNER_TRANSACTIONS === "true";
  const plannerBudget = moved || (owner === "brad" && env.BRAD_ALLOWANCE_INTEGRATION === "true");
  try {
    if (request.method === "GET") {
      const period = allowancePeriod();
      const accountBudget = moved ? await readAccountBudget(env,owner,period) : null;
      if (route === "") return reply({ identity, ...await withPlannerBudget(await summary(env.DB,query,period,accountBudget), env, owner, plannerBudget), ...(moved ? { transactionsManagedInPlanner: true } : {}) });
      if (route === "/manage") {
        const offset = Number(url.searchParams.get("offset") ?? 0);
        if (!Number.isSafeInteger(offset) || offset < 0) throw new InputError("Invalid page offset.");
        const data = await listData(env.DB, query, offset, url.searchParams.get("all") === "1",period,false,false,accountBudget);
        data.summary = await withPlannerBudget(data.summary, env, owner, plannerBudget);
        return reply({ identity, ...data, ...(moved ? { transactionsManagedInPlanner: true } : {}) });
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
    if (moved || (plannerBudget && route === "/settings")) {
      return reply({ error: "Manage your allowance and transactions in the Financial Planner." }, 409);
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

// Current-cycle requests can use the existing owner, removed and booked_on index.
// Materialize rule matches once because several result fields use the same match.
const allowanceRows = (cycleOnly = false) => `
  WITH viewer(owner, cycle_start, cycle_end) AS (VALUES (?, ?, ?)),
  category_rules AS MATERIALIZED (
    SELECT owner,pattern,category,direction,amount_ore FROM shared_category_rules WHERE owner=(SELECT owner FROM viewer)
    UNION ALL SELECT owner,pattern,category,direction,amount_ore FROM personal_planned_category_rules WHERE owner=(SELECT owner FROM viewer)
    UNION ALL SELECT owner,pattern,category,direction,amount_ore FROM allowance_category_specific_rules WHERE owner=(SELECT owner FROM viewer)
    UNION ALL SELECT owner,pattern,category,'debit',-1 FROM allowance_category_rules WHERE owner=(SELECT owner FROM viewer)
  ),
  matched AS MATERIALIZED (
    SELECT t.*, (t.booked_on BETWEEN viewer.cycle_start AND viewer.cycle_end) AS in_cycle,
      COALESCE((SELECT c.category FROM shared_transaction_categories c WHERE c.owner=t.owner AND c.account_id=t.account_id AND c.source_id=t.source_id),
        (SELECT c.category FROM personal_planned_transaction_categories c WHERE c.owner=t.owner AND c.account_id=t.account_id AND c.source_id=t.source_id),
        (SELECT c.category FROM allowance_transaction_categories c WHERE c.owner=t.owner AND c.account_id=t.account_id AND c.source_id=t.source_id)) AS manual_category,
      (SELECT json_object('pattern',r.pattern,'category',r.category,'direction',r.direction,'amountOre',NULLIF(r.amount_ore,-1),
        'targets',json((SELECT g.targets_json FROM category_rule_groups g WHERE g.owner=r.owner AND g.pattern=r.pattern AND g.direction=r.direction AND g.amount_ore=r.amount_ore)))
        FROM category_rules r WHERE r.owner=t.owner AND instr(t.search_text,r.pattern)>0
        AND ((r.direction='debit' AND t.amount_ore<0) OR (r.direction='credit' AND t.amount_ore>0))
        AND (r.amount_ore=-1 OR r.amount_ore=abs(t.amount_ore))
        ORDER BY (r.amount_ore>0) DESC, length(r.pattern) DESC, r.pattern ASC LIMIT 1) AS matched_rule,
      (SELECT json_object('pattern',r.pattern,'include',r.include) FROM allowance_rules r
        WHERE r.owner = t.owner AND instr(t.search_text, r.pattern) > 0
        ORDER BY length(r.pattern) DESC, r.pattern ASC LIMIT 1) AS legacy_rule
    FROM allowance_transactions t JOIN viewer ON t.owner = viewer.owner
    WHERE t.removed = 0 ${cycleOnly ? "AND t.booked_on BETWEEN viewer.cycle_start AND viewer.cycle_end" : ""}
  ), classified AS (
    SELECT *, COALESCE(manual_category, json_extract(matched_rule,'$.category'), CASE WHEN amount_ore<0 AND owner IN ('joint','loan') THEN 'unallocated' WHEN amount_ore<0 AND COALESCE(json_extract(legacy_rule,'$.include'),1)=1 THEN 'allowance' ELSE 'excluded' END) AS budget_category,
      CASE WHEN manual_category IS NOT NULL THEN 'manual' WHEN matched_rule IS NOT NULL THEN 'rule'
        WHEN legacy_rule IS NOT NULL AND amount_ore<0 THEN 'allowance-rule' ELSE 'default' END AS category_source
    FROM matched
  ), transactions AS (
    SELECT *, (in_cycle AND (budget_category='allowance' OR (owner IN ('joint','loan') AND budget_category!='excluded'))) AS counted FROM classified
  )`;

const transactionFields = `account_id AS accountId, source_id AS sourceId, booked_on AS bookedOn,
    description, amount_ore AS amountOre, counted, budget_category AS budgetCategory, category_source AS categorySource,
    CASE WHEN category_source='rule' THEN json_extract(matched_rule,'$.pattern') WHEN category_source='allowance-rule' THEN json_extract(legacy_rule,'$.pattern') END AS appliedRulePattern,
    CASE WHEN category_source='rule' THEN json_extract(matched_rule,'$.direction') WHEN category_source='allowance-rule' THEN 'debit' END AS appliedRuleDirection,
    CASE WHEN category_source='rule' THEN json_extract(matched_rule,'$.amountOre') END AS appliedRuleAmountOre,
    CASE WHEN category_source='rule' THEN json_extract(matched_rule,'$.targets') END AS appliedRuleTargets,
    (SELECT i.imported_at FROM allowance_imports i WHERE i.owner=transactions.owner AND i.account_id=transactions.account_id AND i.id=transactions.import_id) AS importedAt,
    CASE WHEN category_source='manual' THEN COALESCE(json_extract(matched_rule,'$.pattern'),CASE WHEN amount_ore<0 THEN json_extract(legacy_rule,'$.pattern') END) END AS overriddenRulePattern`;

const cycleTransactionRows = `${allowanceRows(true)}
  SELECT ${transactionFields} FROM transactions WHERE in_cycle=1
  ORDER BY booked_on DESC, account_id, source_id`;

const genericMerchantWords = new Set(["bank","payment","transfer","internet","via","autogiro","bankgiro","plusgiro","betalning","overforing","monthly","account","konto","kort","kop","bill","insurance","savings","brad","lotta"]);
const merchantWords = value => String(value || "").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

function merchantMatches(description, name) {
  const merchant = merchantWords(description);
  const expense = merchantWords(String(name).split("(")[0]);
  if (!expense.length || !merchant.length) return false;
  if (expense.join(" ") === merchant.join(" ")) return true;
  const distinctive = expense.filter(word => word.length >= 3 && !genericMerchantWords.has(word) && !/^\d+$/.test(word));
  const overlap = distinctive.filter(word => merchant.includes(word)).length;
  return distinctive.length === 1 ? overlap === 1 : overlap >= Math.max(2,Math.ceil(distinctive.length / 2));
}

function groupTargets(value) {
  if (!value) return [];
  const targets = Array.isArray(value) ? value : JSON.parse(value);
  return Array.isArray(targets) ? targets : [];
}

// Each target can be used once per cycle by a grouped rule. Manual allocations
// and other already allocated payments reserve their budget lines first.
function distributeGroupedRules(rows,budget) {
  const grouped = new Map(), claimed = new Set();
  for (const row of rows) {
    const targets = groupTargets(row.appliedRuleTargets);
    if (row.categorySource === "rule" && row.amountOre < 0 && targets.length > 1) {
      const key = JSON.stringify([row.appliedRulePattern,row.appliedRuleDirection,row.appliedRuleAmountOre]);
      if (!grouped.has(key)) grouped.set(key,{targets,rows:[]});
      grouped.get(key).rows.push(row);
    } else if (row.amountOre < 0 && isBillCategory(row.budgetCategory)) claimed.add(row.budgetCategory);
  }
  const resolved = new Map();
  for (const key of [...grouped.keys()].sort()) {
    const {targets,rows:matches} = grouped.get(key);
    const available = targets.filter(category=>!claimed.has(category) && (!budget || (budget.items || []).filter(item=>item.category===category).length===1));
    matches.sort((a,b)=>a.bookedOn.localeCompare(b.bookedOn) || String(a.importedAt||"").localeCompare(String(b.importedAt||"")) || a.sourceId.localeCompare(b.sourceId));
    matches.forEach((row,index)=>{
      const category = available[index];
      if (category) {
        claimed.add(category);
        resolved.set(row,{...row,budgetCategory:category,groupPosition:targets.indexOf(category)+1,groupSize:targets.length});
      } else {
        resolved.set(row,{...row,budgetCategory:"unallocated",needsReview:true,groupLimitReached:true,groupSize:targets.length});
      }
    });
  }
  return rows.map(row=>resolved.get(row) || row);
}

// Automatic matches are one debit to one budget line. Explicit allocations
// and rules take precedence; ambiguous amounts stay visible for review.
export function reconcileTransactionRows(rows, budget) {
  rows = distributeGroupedRules(rows,budget);
  const candidates = (budget?.items || []).filter(item =>
    /^bill:[\w.-]{1,100}$/.test(item.category) && Number.isSafeInteger(item.plannedOre) && item.plannedOre >= 0);
  const unique = candidates.filter(item => candidates.filter(peer => peer.category === item.category).length === 1);
  const claimed = new Set(rows.filter(row => row.amountOre < 0 && row.budgetCategory.startsWith("bill:")).map(row => row.budgetCategory));
  const available = unique.filter(item => !claimed.has(item.category));
  const open = rows.filter(row => row.amountOre < 0 && row.categorySource === "default");
  const amountMatches = (row,item) => -row.amountOre === (item.paid && Number.isSafeInteger(item.recordedOre) ? item.recordedOre : item.plannedOre);
  const sameAccount = item => !budget?.owner || item.account == null || item.account === budget.owner;
  const matches = new Map(open.map(row => [row, available.filter(item => sameAccount(item) && amountMatches(row,item) && merchantMatches(row.description,item.name))]));
  const competing = new Map();
  for (const items of matches.values()) for (const item of items) competing.set(item.category,(competing.get(item.category) || 0) + 1);
  const resolved = new Map();
  for (const [row,items] of matches) {
    if (items.length !== 1 || competing.get(items[0].category) !== 1) continue;
    const item = items[0];
    claimed.add(item.category);
    resolved.set(row,{ ...row, counted: row.budgetCategory === "allowance" ? 0 : row.counted, budgetCategory:item.category, categorySource:"reconciled", reconciliationName:item.name, recordedPayment:!!item.paid });
  }
  return rows.map(row => {
    if (resolved.has(row)) return resolved.get(row);
    if (row.budgetCategory.startsWith("bill:")) {
      const item = unique.find(candidate => candidate.category === row.budgetCategory);
      if (item && row.amountOre < 0) return { ...row, reconciliationName:item.name, recordedPayment:!!item.paid };
      if (!item && budget) return { ...row, needsReview:true };
    }
    if (!matches.has(row)) return row;
    const remaining = available.filter(item => !claimed.has(item.category));
    const strong = remaining.filter(item => amountMatches(row,item) && merchantMatches(row.description,item.name));
    const suggestions = strong.length ? strong : remaining.filter(item => amountMatches(row,item) || merchantMatches(row.description,item.name));
    if (suggestions.length !== 1) return row;
    const item = suggestions[0];
    return { ...row, suggestedCategory:item.category, suggestedName:item.name, suggestedRecordedPayment:!!item.paid };
  });
}

function transactionGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    const category = row.budgetCategory;
    if (!groups.has(category)) groups.set(category,{ category, spentOre:0, grossSpentOre:0, reimbursementsOre:0, transactionCount:0, unallocatedCount:0, reconciledCount:0 });
    const group = groups.get(category);
    group.spentOre -= row.amountOre;
    if (row.amountOre < 0) group.grossSpentOre -= row.amountOre;
    else group.reimbursementsOre += row.amountOre;
    group.transactionCount++;
    if (row.amountOre < 0 && (row.categorySource === "default" || row.needsReview)) group.unallocatedCount++;
    if (row.categorySource === "reconciled" || row.reconciliationName) group.reconciledCount++;
  }
  return [...groups.values()];
}

function allowanceBreakdown(rows) {
  const allowance = transactionGroups(rows).find(group => group.category === "allowance");
  return { spentOre:allowance?.spentOre ?? 0, grossSpentOre:allowance?.grossSpentOre ?? 0, reimbursementsOre:allowance?.reimbursementsOre ?? 0 };
}

async function readAccountBudget(env,owner,period) {
  try { return await env.BUDGET_BILLS.accountBudget(owner,period.cycleStart); }
  catch { return null; }
}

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
  return query(`${allowanceRows(true)}
    SELECT
      (SELECT monthly_ore FROM allowance_settings WHERE owner = viewer.owner) AS monthlyOre,
      COALESCE(SUM(-amount_ore), 0) AS spentOre,
      COALESCE(SUM(-amount_ore) FILTER (WHERE amount_ore<0), 0) AS grossSpentOre,
      COALESCE(SUM(amount_ore) FILTER (WHERE amount_ore>0), 0) AS reimbursementsOre
    FROM viewer LEFT JOIN transactions ON counted=1`, period.cycleStart, period.cycleEnd);
}

function balance(period, row) {
  return {
    ...period,
    ...row,
    remainingOre: row.monthlyOre === null ? null : row.monthlyOre - row.spentOre,
    grossRemainingOre: row.monthlyOre === null ? null : row.monthlyOre - row.grossSpentOre,
  };
}

async function withPlannerBudget(summary, env, owner, enabled) {
  if (!enabled) return summary;
  try {
    let budget;
    if (env.PLANNER_TRANSACTIONS === "true") {
      try { budget = await env.BUDGET_BILLS.allowanceBudget(owner, summary.cycleStart); } catch {
        if (owner === "brad") budget = await env.BUDGET_BILLS.bradAllowanceBudget(summary.cycleStart);
      }
    } else budget = await env.BUDGET_BILLS.bradAllowanceBudget(summary.cycleStart);
    if (budget?.cycleStart === summary.cycleStart && budget.cycleEnd === summary.cycleEnd &&
        Number.isSafeInteger(budget.budgetOre) && budget.budgetOre >= 0) {
      return {
        ...summary,
        monthlyOre: budget.budgetOre,
        remainingOre: budget.budgetOre - summary.spentOre,
        grossRemainingOre: budget.budgetOre - summary.grossSpentOre,
        budgetSource: "planner",
      };
    }
  } catch { /* The local setting remains available while the planner is offline. */ }
  return { ...summary, budgetSource: "planner-unavailable" };
}

// Private service-binding summary. The identity is fixed to Brad, and the
// result contains no transaction records, descriptions, or account details.
function periodFromStart(cycleStart) {
  if (typeof cycleStart !== "string" || !/^\d{4}-\d{2}-25$/.test(cycleStart)) return null;
  const date = new Date(cycleStart + "T12:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== cycleStart) return null;
  const period = allowancePeriod(date);
  return period.cycleStart === cycleStart ? period : null;
}

export async function bradAllowanceSpending(db, cycleStart, accountBudget) {
  const period = periodFromStart(cycleStart);
  if (!period) return null;
  const [result] = await db.batch([db.prepare(cycleTransactionRows).bind("brad",period.cycleStart,period.cycleEnd)]);
  const rows = reconcileTransactionRows(result.results,accountBudget);
  return { cycleStart: period.cycleStart, cycleEnd: period.cycleEnd, spentOre: allowanceBreakdown(rows).spentOre, transactionCount:rows.length };
}

export async function householdSpending(db, cycleStart, accountBudgets = {}) {
  const period = periodFromStart(cycleStart);
  if (!period) return null;
  const owners = ["brad", "lotta", "joint", "loan"];
  const results = await db.batch(owners.map(owner => db.prepare(cycleTransactionRows).bind(owner,period.cycleStart,period.cycleEnd)));
  const allowances = {};
  const accounts = {};
  const bills = { brad:{}, lotta:{}, joint: {}, loan: {} };
  const sharedCategories = { joint: {}, loan: {} };
  const personalPending = {};
  let personalJointSpentOre = 0;
  const categories = Object.fromEntries([...budgetCategories].filter(key => key !== "allowance" && key !== "excluded").map(key => [key, { spentOre: 0, grossSpentOre: 0, reimbursementsOre: 0, transactionCount: 0 }]));
  for (const [index, owner] of owners.entries()) {
    const shared = owner === "joint" || owner === "loan";
    const groups = transactionGroups(reconcileTransactionRows(results[index].results, accountBudgets?.[owner]));
    if (shared) {
      const record = { spentOre: 0, grossSpentOre: 0, reimbursementsOre: 0, transactionCount: 0, unallocatedCount: 0, reconciledCount:0 };
      for (const row of groups) {
        if (row.category === "excluded") continue;
        for (const key of ["spentOre","grossSpentOre","reimbursementsOre","transactionCount","unallocatedCount","reconciledCount"]) record[key] += row[key];
        const aggregate = { spentOre: row.spentOre, grossSpentOre: row.grossSpentOre, reimbursementsOre: row.reimbursementsOre, transactionCount: row.transactionCount };
        sharedCategories[owner][row.category] = aggregate;
      }
      const lastImport = await db.prepare("SELECT MAX(imported_at) AS importedAt FROM allowance_imports WHERE owner=?").bind(owner).first();
      accounts[owner] = { ...record, lastImport: lastImport?.importedAt ?? null };
    } else {
    const allowance = groups.find(row => row.category === "allowance");
    allowances[owner] = { spentOre: allowance?.spentOre ?? 0, grossSpentOre: allowance?.grossSpentOre ?? 0, reimbursementsOre: allowance?.reimbursementsOre ?? 0,
      transactionCount: groups.reduce((sum, row) => sum + row.transactionCount, 0) };
      personalJointSpentOre += groups.filter(row => ["groceries","restaurants","fuel"].includes(row.category)).reduce((sum,row) => sum + row.spentOre, 0);
    }
    for (const row of groups) {
      if (!shared && row.category === "unallocated") personalPending[owner] = { spentOre:row.spentOre,grossSpentOre:row.grossSpentOre,reimbursementsOre:row.reimbursementsOre,transactionCount:row.transactionCount };
      if (isBillCategory(row.category)) bills[owner][row.category] = { spentOre:row.spentOre,grossSpentOre:row.grossSpentOre,reimbursementsOre:row.reimbursementsOre,transactionCount:row.transactionCount };
      if (owner === "loan" || !Object.hasOwn(categories, row.category)) continue;
      categories[row.category].spentOre += row.spentOre;
      categories[row.category].grossSpentOre += row.grossSpentOre;
      categories[row.category].reimbursementsOre += row.reimbursementsOre;
      categories[row.category].transactionCount += row.transactionCount;
    }
  }
  return { cycleStart: period.cycleStart, cycleEnd: period.cycleEnd, allowances, categories, accounts, bills, sharedCategories, personalPending, personalJointSpentOre };
}

// The planner forwards the signed assertion over its private service binding.
// The owner is derived here from that token, never from a browser-supplied owner.
export async function plannerTransactions(env, input) {
  const fail = (status, error) => ({ status, data: { error } });
  if (env.PLANNER_TRANSACTIONS !== "true" || typeof input?.assertion !== "string") return fail(401, "Sign in to manage transactions.");
  const request = new Request("https://planner.invalid", { headers: { "Cf-Access-Jwt-Assertion": input.assertion } });
  const auth = await allowanceOwner(request, env, env.PLANNER_ACCESS_AUDIENCE);
  if (auth.status) return fail(auth.status, "Sign in with your Brad or Lotta account to manage transactions.");
  return executeTransactionRequest(env, input, auth.owner);
}

// Lotta's existing dedicated Access application grants access to her ledger
// alone. It uses the same transaction operations as the household planner.
export async function handleLottaTransactions(request, env, url) {
  if (env.PLANNER_TRANSACTIONS !== "true") return reply({ error: "Transactions unavailable." }, 503);
  const auth = await allowanceOwner(request, env, env.VAULT_ACCESS_AUDIENCE);
  if (auth.status) return reply({ error: "Sign in with your allowance account." }, auth.status);
  if (auth.owner !== "lotta") return reply({ error: "Transactions are unavailable for this login." }, 403);
  const input = { method: request.method, route: url.pathname.slice("/api/transactions".length),
    cycleStart: url.searchParams.get("cycleStart"), scope: url.searchParams.get("scope"), offset: url.searchParams.get("offset"), all: url.searchParams.get("all") === "1" };
  if (request.method === "POST") {
    if (request.headers.get("Origin") !== url.origin || request.headers.get("Content-Type")?.split(";", 1)[0].trim() !== "application/json") {
      return reply({ error: "Expected a same-origin JSON request." }, 403);
    }
    input.identity = request.headers.get("X-Transaction-Identity");
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > 1_000_000) return reply({ error: "Request is too large." }, 413);
    try { input.body = JSON.parse(raw); } catch { return reply({ error: "Invalid JSON." }, 400); }
  } else if (request.method !== "GET" || input.route) return reply({ error: "Method not allowed." }, 405);
  if (input.method === "GET" && ["personal","joint","loan"].includes(input.scope || "personal")) {
    const period = input.cycleStart ? periodFromStart(input.cycleStart) : allowancePeriod();
    if (period) input.accountBudget = await readAccountBudget(env,input.scope === "joint" || input.scope === "loan" ? input.scope : "lotta",period);
  }
  const result = await executeTransactionRequest(env, input, "lotta");
  if (result.status === 200 && result.data.summary) {
    if (["joint","loan"].includes(input.scope)) {
      if (input.accountBudget) result.data.summary = { ...result.data.summary, monthlyOre: input.accountBudget.budgetOre, budgetSource: "planner" };
    } else result.data.summary = await withPlannerBudget(result.data.summary, env, "lotta", true);
  }
  return reply(result.data, result.status);
}

async function executeTransactionRequest(env, input, viewer) {
  const fail = (status, error) => ({ status, data: { error } });
  const scope = input.scope || "personal";
  if (!["personal","joint","loan"].includes(scope)) return fail(400, "Invalid transaction account.");
  const owner = scope === "personal" ? viewer : scope;
  const shared = scope !== "personal";
  const query = (sql, ...args) => env.DB.prepare(sql).bind(owner, ...args);
  try {
    if (input.method === "GET") {
      const offset = Number(input.offset ?? 0);
      const period = input.cycleStart ? periodFromStart(input.cycleStart) : allowancePeriod();
      if (!Number.isSafeInteger(offset) || offset < 0 || !period) throw new InputError("Invalid transaction period or page.");
      const accountBudget = shared ? input.accountBudget : input.personalBudgets?.[viewer] || input.accountBudget;
      return { status: 200, data: { identity: viewer, scope, ...await listData(env.DB, query, offset, input.all === true, period, true, shared, accountBudget) } };
    }
    if (input.method !== "POST") return fail(405, "Method not allowed.");
    if (input.identity !== viewer) return fail(409, "Reload your transactions before saving.");
    const routes = new Set(["/accounts", "/imports", "/transactions/category", "/transactions/remove", "/category-rules", "/rules"]);
    if (!routes.has(input.route)) return fail(404, "Unknown transaction route.");
    if (!input.body || typeof input.body !== "object" || Array.isArray(input.body)) throw new InputError("Invalid request.");
    if (shared && ["/accounts","/rules"].includes(input.route)) return fail(400, "Choose an existing shared account.");
    const response = await mutate(env.DB, query, input.route, input.body, shared ? owner : null);
    return { status: response.status, data: await response.json() };
  } catch (error) {
    if (error instanceof InputError) return fail(400, error.message);
    return fail(503, "Transactions are temporarily unavailable.");
  }
}

async function summary(db,query,period = allowancePeriod(),accountBudget = null) {
  if (!accountBudget) return balance(period,await summaryQuery(query,period).first());
  const [current,result] = await db.batch([summaryQuery(query,period),query(cycleTransactionRows,period.cycleStart,period.cycleEnd)]);
  return balance(period,{...current.results[0],...allowanceBreakdown(reconcileTransactionRows(result.results,accountBudget))});
}

async function listData(db, query, offset, all, period = allowancePeriod(), planner = false, shared = false, accountBudget = null) {
  const [current, accounts, rules, transactions, imports, categoryRules, cycleRows] = await db.batch([
    summaryQuery(query, period),
    query("SELECT id, name FROM allowance_accounts WHERE owner = ? ORDER BY name, id"),
    query("SELECT pattern, include FROM allowance_rules WHERE owner = ? ORDER BY pattern"),
    query(`${allowanceRows(!all)} SELECT ${transactionFields} FROM transactions WHERE ${planner ? "in_cycle" : "counted"} = 1 OR ?
      ORDER BY booked_on DESC, account_id, source_id LIMIT 200 OFFSET ?`,
      period.cycleStart, period.cycleEnd, Number(all), offset),
    query(`SELECT id, account_id AS accountId, imported_at AS importedAt, submitted, inserted
      FROM allowance_imports WHERE owner = ? ORDER BY imported_at DESC, id LIMIT 50`),
    query(`WITH viewer(owner) AS (VALUES (?)), all_rules AS (
      SELECT owner,pattern,category,'debit' AS direction,-1 AS amount_ore FROM allowance_category_rules
      UNION ALL SELECT owner,pattern,category,direction,amount_ore FROM allowance_category_specific_rules
      UNION ALL SELECT owner,pattern,category,direction,amount_ore FROM shared_category_rules
      UNION ALL SELECT owner,pattern,category,direction,amount_ore FROM personal_planned_category_rules
      ) SELECT r.pattern,r.category,r.direction,NULLIF(r.amount_ore,-1) AS amountOre,g.targets_json AS targetsJson
      FROM all_rules r JOIN viewer v ON v.owner=r.owner
      LEFT JOIN category_rule_groups g ON g.owner=r.owner AND g.pattern=r.pattern AND g.direction=r.direction AND g.amount_ore=r.amount_ore
      ORDER BY r.pattern,r.direction,amountOre`),
    ...(shared || planner || accountBudget ? [query(cycleTransactionRows,period.cycleStart,period.cycleEnd)] : []),
  ]);
  let ledger = transactions.results;
  let reconciliation;
  let currentSummary = current.results[0];
  if (cycleRows) {
    const resolved = reconcileTransactionRows(cycleRows.results,accountBudget);
    const byId = new Map(resolved.map(row => [row.accountId + "\0" + row.sourceId,row]));
    ledger = ledger.map(row => byId.get(row.accountId + "\0" + row.sourceId) ||
      (row.appliedRuleTargets ? {...row,budgetCategory:"unallocated",groupOutsideCycle:true} : row));
    if (!shared) {
      currentSummary = {...currentSummary,...allowanceBreakdown(resolved)};
      if (!planner && !all) ledger = ledger.filter(row=>row.counted);
    }
    const pending = resolved.filter(row => row.needsReview || row.budgetCategory === "planned" || row.amountOre < 0 && row.budgetCategory === "unallocated");
    reconciliation = {
      matchedCount: resolved.filter(row => row.amountOre < 0 && row.reconciliationName).length,
      matchedOre: resolved.filter(row=>isBillCategory(row.budgetCategory) && !row.needsReview).reduce((total,row)=>total-row.amountOre,0),
      pendingCount: pending.length,
      pendingOre: pending.reduce((total,row) => total - row.amountOre,0),
      ...(shared ? {} : {suggestedCount:resolved.filter(row=>row.suggestedCategory).length}),
    };
  }
  return { summary: balance(period, currentSummary), accounts: accounts.results,
    rules: rules.results, transactions: ledger, imports: imports.results, ...(planner ? { categoryRules: categoryRules.results.map(({targetsJson,...rule})=>({...rule,...(targetsJson?{groupTargets:groupTargets(targetsJson)}:{})})) } : {}),
    ...(shared || planner || accountBudget ? { reconciliation, accountBudget } : {}) };
}

async function mutate(db, query, route, body, shared = null) {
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
    case "/transactions/category": {
      const accountId = field(body.accountId, 120), sourceId = field(body.sourceId, 200);
      if (!await query("SELECT 1 FROM allowance_transactions WHERE owner=? AND account_id=? AND source_id=? AND removed=0", accountId, sourceId).first()) {
        return reply({ error: "Transaction not found." }, 404);
      }
      if (shared) {
        if (body.category === null) await query("DELETE FROM shared_transaction_categories WHERE owner=? AND account_id=? AND source_id=?",accountId,sourceId).run();
        else await query(`INSERT INTO shared_transaction_categories (owner,account_id,source_id,category) VALUES (?,?,?,?)
          ON CONFLICT (owner,account_id,source_id) DO UPDATE SET category=excluded.category`,accountId,sourceId,sharedCategory(body.category,shared)).run();
      } else {
        const statements = [
          query("DELETE FROM allowance_transaction_categories WHERE owner=? AND account_id=? AND source_id=?",accountId,sourceId),
          query("DELETE FROM personal_planned_transaction_categories WHERE owner=? AND account_id=? AND source_id=?",accountId,sourceId),
        ];
        if (body.category !== null) {
          const planned = isBillCategory(body.category);
          const table = planned ? "personal_planned_transaction_categories" : "allowance_transaction_categories";
          statements.push(query(`INSERT INTO ${table} (owner,account_id,source_id,category) VALUES (?,?,?,?)`,accountId,sourceId,planned ? body.category : category(body.category)));
        }
        await db.batch(statements);
      }
      break;
    }
    case "/category-rules": {
      const {pattern,direction,amountOre} = ruleKey(body);
      const amount = amountOre ?? -1;
      const selected = {pattern,direction,amountOre};
      const statements = deleteRuleStatements(query,shared,selected);
      if (body.remove !== true) {
        const additional = body.additionalCategories ?? [];
        if (!Array.isArray(additional) || additional.length > 19) throw new InputError("Choose up to 20 planned expenses.");
        const targets = [body.category,...additional];
        if (additional.length && (direction !== "debit" || amountOre === null || !targets.every(isBillCategory) || new Set(targets).size !== targets.length)) {
          throw new InputError("A grouped rule needs an exact purchase amount and distinct planned expenses.");
        }
        if (body.previous) {
          const previous = ruleKey(body.previous);
          if (previous.pattern !== pattern || previous.direction !== direction || previous.amountOre !== amountOre) statements.push(...deleteRuleStatements(query,shared,previous));
        }
        if (shared) statements.push(query("INSERT INTO shared_category_rules (owner,pattern,direction,amount_ore,category) VALUES (?,?,?,?,?)",pattern,direction,amount,sharedCategory(body.category,shared)));
        else if (isBillCategory(body.category)) statements.push(query("INSERT INTO personal_planned_category_rules (owner,pattern,direction,amount_ore,category) VALUES (?,?,?,?,?)",pattern,direction,amount,body.category));
        else if (direction === "debit" && amountOre === null) statements.push(query("INSERT INTO allowance_category_rules (owner,pattern,category) VALUES (?,?,?)",pattern,category(body.category)));
        else statements.push(query("INSERT INTO allowance_category_specific_rules (owner,pattern,direction,amount_ore,category) VALUES (?,?,?,?,?)",pattern,direction,amount,category(body.category)));
        if (additional.length) statements.push(query("INSERT INTO category_rule_groups (owner,pattern,direction,amount_ore,targets_json) VALUES (?,?,?,?,?)",pattern,direction,amount,JSON.stringify(targets)));
      }
      await db.batch(statements);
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
  const importedAt = new Date().toISOString();
  const [, , result] = await db.batch([
    query(`INSERT INTO allowance_imports (owner, account_id, id, imported_at, submitted)
      VALUES (?, ?, ?, ?, ?)`, accountId, id, importedAt, transactions.length),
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
  return reply({ imported: result.results[0].inserted, submitted: transactions.length, importedAt, accountId }, 201);
}
