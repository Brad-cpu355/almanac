import { test } from "node:test";
import assert from "node:assert/strict";
import allowanceWorker from "../src/allowance-worker.js";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { runInNewContext } from "node:vm";
import { handleBudgetBills } from "../src/budget-bills.js";
import { allowancePeriod, handlePersonalAllowance, bradAllowanceSpending, householdSpending, plannerTransactions } from "../src/personal-allowance.js";

test("switches allowance cycles at midnight on the 25th in Stockholm", () => {
  for (const [instant, cycleStart, cycleEnd] of [
    ["2026-11-24T22:59:59Z", "2026-10-25", "2026-11-24"],
    ["2026-11-24T23:00:00Z", "2026-11-25", "2026-12-24"],
    ["2026-12-12T12:00:00Z", "2026-11-25", "2026-12-24"],
    ["2026-12-24T23:00:00Z", "2026-12-25", "2027-01-24"],
    ["2027-01-12T12:00:00Z", "2026-12-25", "2027-01-24"],
    ["2027-06-24T22:00:00Z", "2027-06-25", "2027-07-24"],
  ]) {
    const period = allowancePeriod(new Date(instant));
    assert.deepEqual([period.cycleStart, period.cycleEnd], [cycleStart, cycleEnd]);
  }
});

test("the Almanac allowance header displays gross overspending for either account", async () => {
  const script = readFileSync(new URL("../public/personal-allowance.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/, "").replace(/refresh\(\);\s*$/, "");
  const header = { hidden: true, textContent: "", dataset: {} };
  const totals = { textContent: "", append(...values) { this.textContent += values.join(""); } };
  const panel = { hidden: true };
  let summary = { identity: "brad", cycleStart: "2026-11-25", cycleEnd: "2026-12-24",
    monthlyOre: 400000, grossSpentOre: 495284, reimbursementsOre: 136995, spentOre: 358289,
    remainingOre: 41711, grossRemainingOre: -95284, budgetSource: "planner" };
  const context = {
    document: {
      hidden: false, addEventListener() {},
      getElementById(id) { return { allowanceHeaderBalance: header, allowanceTotals: totals, personalAllowance: panel }[id] ?? null; },
    },
    window: { addEventListener() {} },
    setInterval() {},
    fetch: async () => ({ ok: true, json: async () => summary }),
  };
  runInNewContext(script,context);
  await runInNewContext("refresh()",context);
  assert.equal(header.dataset.balance,"over");
  assert.match(header.textContent,/952,84\s*kr gross spending over allowance/);
  assert.match(totals.textContent,/3\s*582,89\s*kr net spending/);
  summary = { ...summary, identity:"lotta", monthlyOre:350000, grossSpentOre:400000, reimbursementsOre:100000,
    spentOre:300000, remainingOre:50000, grossRemainingOre:-50000 };
  await runInNewContext("refresh()",context);
  assert.equal(header.dataset.balance,"over");
  assert.match(header.textContent,/500,00\s*kr gross spending over allowance/);
});

const origin = "https://almanac.test";
const pathname = "/api/personal-allowance";
const issuer = "https://test.cloudflareaccess.com";
const key = await crypto.subtle.generateKey({
  name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256",
}, true, ["sign", "verify"]);
const jwk = { ...await crypto.subtle.exportKey("jwk", key.publicKey), kid: "test" };
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
async function token(email, extra = {}) {
  const head = encode({ alg: "RS256", kid: jwk.kid });
  const body = encode({ iss: issuer, aud: ["dev"], exp: Date.now() / 1000 + 300, email, ...extra });
  const signed = head + "." + body;
  const signature = await crypto.subtle.sign(key.privateKey.algorithm, key.privateKey, Buffer.from(signed));
  return signed + "." + Buffer.from(signature).toString("base64url");
}

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/allowance/0001_personal_allowance.sql", import.meta.url), "utf8"));
  return {
    prepare(sql) {
      return { bind(...args) {
        const statement = db.prepare(sql);
        return {
          first: async () => statement.get(...args),
          run: async () => ({ meta: statement.run(...args) }),
          execute: () => ({ results: statement.all(...args) }),
        };
      } };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map(statement => statement.execute());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

test("isolates accounts, transactions, import history, rules and totals in both environments", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [jwk] });
  });
  const bradEmail = "brad@example.test";
  const lottaEmail = "lotta@example.test";
  for (const audience of ["dev", "prod"]) {
    const env = {
      VAULT_ACCESS_ISSUER: issuer, VAULT_ACCESS_AUDIENCE: audience,
      ALLOWANCE_BRAD_EMAIL: bradEmail, ALLOWANCE_LOTTA_EMAIL: lottaEmail, DB: database(),
    };
    const brad = await token(bradEmail, { aud: [audience] });
    const lotta = await token(lottaEmail, { aud: [audience] });
    async function call(jwt, path = "", body, identity, headers = {}) {
      const url = new URL(pathname + path, origin);
      const request = new Request(url, { method: body === undefined ? "GET" : "POST",
        headers: {
          ...(jwt ? { "Cf-Access-Jwt-Assertion": jwt } : {}),
          ...(body === undefined ? {} : { Origin: origin, "Content-Type": "application/json",
            "X-Allowance-Identity": identity }),
          ...headers,
        },
        body: JSON.stringify(body),
      });
      const response = await handlePersonalAllowance(request, env, url);
      assert.match(response.headers.get("Cache-Control"), /no-store/);
      return { status: response.status, ...await response.json() };
    }
    assert.equal((await call(null, "", undefined, undefined, { "Cf-Access-Authenticated-User-Email": bradEmail })).status, 401);
    assert.equal((await call(await token(bradEmail, { aud: ["other"] }))).status, 401);
    assert.equal((await call(await token(bradEmail, { aud: [audience], exp: 1 }))).status, 401);
    assert.equal((await call(brad + "invalid")).status, 401);
    assert.equal((await call(await token("unknown@example.test", { aud: [audience] }))).status, 403);
    assert.equal((await call(brad, "/settings", { monthlyOre: 10000 }, "lotta")).status, 409);
    assert.equal((await call(brad, "/settings", { monthlyOre: 10000 }, "brad", { Origin: "https://elsewhere.test" })).status, 403);
    for (const [jwt, owner, allowance] of [[brad, "brad", 15000], [lotta, "lotta", 30000]]) {
      assert.equal((await call(jwt, "/settings", { monthlyOre: allowance }, owner)).status, 200);
      assert.equal((await call(jwt, "/accounts", { name: owner }, owner)).status, 200);
    }
    const bradData = await call(brad, "/manage?owner=lotta");
    const lottaData = await call(lotta, "/manage?owner=brad");
    assert.deepEqual(bradData.accounts.map(account => account.name), ["brad"]);
    assert.deepEqual(lottaData.accounts.map(account => account.name), ["lotta"]);
    const bradAccount = bradData.accounts[0].id;
    const lottaAccount = lottaData.accounts[0].id;
    const { cycleStart: bookedOn, cycleEnd } = await call(brad);
    const transactions = [{ sourceId: "same-bank-id", bookedOn, description: "Test Debit", amountOre: -170 }];
    const load = (jwt, owner, accountId) => call(jwt, "/imports", { accountId, transactions, owner: "brad" }, owner);
    assert.equal((await load(lotta, "lotta", bradAccount)).status, 404);
    assert.equal((await load(brad, "brad", lottaAccount)).status, 404);
    assert.equal((await load(brad, "brad", bradAccount)).imported, 1);
    assert.equal((await load(brad, "brad", bradAccount)).imported, 0);
    assert.equal((await load(lotta, "lotta", lottaAccount)).imported, 1);
    assert.equal((await call(brad, "/accounts", { name: "Second" }, "brad")).status, 200);
    const second = (await call(brad, "/manage")).accounts.find(account => account.name === "Second").id;
    const concurrent = await Promise.all([load(brad, "brad", second), load(brad, "brad", second)]);
    assert.deepEqual(concurrent.map(result => result.imported).sort(), [0, 1]);
    assert.equal((await call(brad, "?owner=lotta")).remainingOre, 14660);
    assert.equal((await call(lotta, "?owner=brad")).remainingOre, 29830);
    assert.equal((await call(brad, "/rules", { pattern: "TEST", include: false }, "brad")).status, 200);
    assert.equal((await call(brad)).spentOre, 0);
    assert.equal((await call(lotta)).spentOre, 170);
    const removal = { accountId: bradAccount, sourceId: transactions[0].sourceId };
    assert.equal((await call(lotta, "/transactions/remove", removal, "lotta")).status, 404);
    const dedicatedEnv = { ...env, VAULT_ACCESS_AUDIENCE: "lotta-production" };
    const lottaDedicated = await token(lottaEmail, { aud: ["lotta-production"] });
    const bradDedicated = await token(bradEmail, { aud: ["lotta-production"] });
    const dedicated = (jwt, path) => allowanceWorker.fetch(new Request(origin + path, {
      headers: { "Cf-Access-Jwt-Assertion": jwt },
    }), dedicatedEnv);
    assert.equal((await dedicated(lotta, pathname)).status, 401);
    assert.equal((await dedicated(bradDedicated, pathname)).status, 403);
    for (const path of ["/index.html", "/api/budget-bills", "/api/vault", "/vault.js"]) {
      assert.equal((await dedicated(lottaDedicated, path)).status, 404);
    }
    const scoped = await dedicated(lottaDedicated, pathname + "/manage?owner=brad&accountId=" + bradAccount);
    assert.equal(scoped.status, 200);
    assert.match(scoped.headers.get("Cache-Control"), /no-store/);
    const scopedData = await scoped.json();
    assert.equal(scopedData.identity, "lotta");
    assert.deepEqual(scopedData.transactions.map(row => row.accountId), [lottaAccount]);
    assert.deepEqual(scopedData.imports.map(row => row.accountId), [lottaAccount]);
    const lottaManage = await call(lotta, "/manage");
    assert.deepEqual(lottaManage.rules, []);
    assert.deepEqual(lottaManage.transactions.map(row => row.accountId), [lottaAccount]);
    assert.deepEqual(lottaManage.imports.map(row => row.accountId), [lottaAccount]);
    assert.equal((await call(brad, "/transactions/remove", removal, "brad")).status, 200);
    assert.equal((await load(brad, "brad", bradAccount)).imported, 0);
    assert.equal((await call(brad, "/manage")).transactions.length, 0);
    const all = await call(brad, "/manage?all=1");
    assert.deepEqual(all.transactions.map(row => [row.accountId, row.counted]), [[second, 0]]);

    // Reproduce the reported totals across the two calendar months of a pay cycle.
    const priorDate = new Date(Date.parse(bookedOn) - 86400000).toISOString().slice(0, 10);
    const nextDate = new Date(Date.parse(cycleEnd) + 86400000).toISOString().slice(0, 10);
    assert.equal((await call(brad, "/settings", { monthlyOre: 400000 }, "brad")).status, 200);
    const rows = [
      ...Array(17).fill(-1), -181347, 7400,
      ...Array(22).fill(-1), -336475, 4295,
    ].map((amountOre, index) => ({
      amountOre, sourceId: "reconcile-" + index, bookedOn: index < 19 ? bookedOn : cycleEnd,
      description: index === 41 ? "Monthly purchase" : "Bank transaction",
    }));
    const importRows = transactions => call(brad, "/imports", { accountId: bradAccount, transactions }, "brad");
    const reconcile = async (count, spentOre) => {
      const manage = await call(brad, "/manage");
      assert.equal(manage.transactions.length, count);
      assert.ok(manage.transactions.every(row => row.counted === 1 && row.bookedOn >= bookedOn && row.bookedOn <= cycleEnd));
      assert.equal(-manage.transactions.reduce((sum, row) => sum + row.amountOre, 0), spentOre);
      const { status, identity, ...summary } = await call(brad);
      const { remainingOre, spentOre: serviceSpent } = summary;
      assert.equal(summary.cycleStart, bookedOn);
      assert.equal(summary.cycleEnd, cycleEnd);
      assert.equal(remainingOre, 400000 - spentOre);
      assert.deepEqual(manage.summary, summary);
      assert.equal(serviceSpent, spentOre);
    };
    assert.equal((await importRows(rows)).imported, 43);
    const outside = [priorDate, nextDate].map(date => ({
      sourceId: date, bookedOn: date, amountOre: -90000, description: "Outside the cycle",
    }));
    assert.equal((await importRows(outside)).imported, 2);
    await reconcile(41, 517861);
    const grossOnly = await call(brad);
    assert.equal(grossOnly.grossSpentOre, 517861);
    assert.equal(grossOnly.grossRemainingOre, -117861);
    assert.equal(grossOnly.reimbursementsOre, 0);
    for (const credit of rows.filter(row => row.amountOre > 0)) {
      assert.equal((await call(brad, "/transactions/category", { accountId: bradAccount, sourceId: credit.sourceId, category: "allowance" }, "brad")).status, 200);
    }
    await reconcile(43, 506166);
    const reimbursed = await call(brad);
    assert.equal(reimbursed.grossSpentOre, 517861);
    assert.equal(reimbursed.reimbursementsOre, 11695);
    assert.equal(reimbursed.grossRemainingOre, -117861);
    const history = await call(brad, "/manage?all=1");
    assert.equal(history.transactions.length, 46);
    assert.deepEqual(history.transactions.filter(row => row.description === "Outside the cycle").map(row => row.counted), [0, 0]);
    assert.equal((await call(brad, "/rules", { pattern: "purchase", include: false }, "brad")).status, 200);
    await reconcile(42, 169691);
    assert.equal((await call(brad, "/rules", { pattern: "monthly purchase", include: true }, "brad")).status, 200);
    await reconcile(43, 506166);
    assert.equal((await call(brad, "/transactions/remove", {
      accountId: bradAccount, sourceId: rows.at(-1).sourceId,
    }, "brad")).status, 200);
    await reconcile(42, 510461);
  }
});

test("Brad uses the current planner budget and exports only his cycle spending; Lotta keeps her own allowance", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [jwk] }));
  const db = database();
  const period = allowancePeriod();
  let budgetOre = 400000, unavailable = false;
  const env = {
    VAULT_ACCESS_ISSUER: issuer, VAULT_ACCESS_AUDIENCE: "dev", ALLOWANCE_BRAD_EMAIL: "brad@example.test",
    ALLOWANCE_LOTTA_EMAIL: "lotta@example.test", DB: db, BRAD_ALLOWANCE_INTEGRATION: "true",
    BUDGET_BILLS: { async bradAllowanceBudget(cycleStart) {
      assert.equal(cycleStart, period.cycleStart);
      if (unavailable) throw new Error("offline");
      return { cycleStart, cycleEnd: period.cycleEnd, budgetOre };
    } },
  };
  async function call(owner, route = "", body) {
    const url = new URL(pathname + route, origin);
    const jwt = await token(owner + "@example.test");
    const request = new Request(url, { method: body === undefined ? "GET" : "POST", headers: {
      "Cf-Access-Jwt-Assertion": jwt, Origin: origin, "Content-Type": "application/json", "X-Allowance-Identity": owner,
    }, body: JSON.stringify(body) });
    const result = await handlePersonalAllowance(request, env, url);
    return { status: result.status, ...await result.json() };
  }
  assert.equal((await call("brad", "/settings", { monthlyOre: 100 })).status, 409);
  assert.equal((await call("lotta", "/settings", { monthlyOre: 300000 })).status, 200);
  for (const owner of ["brad", "lotta"]) {
    await call(owner, "/accounts", { name: owner });
    const accountId = (await call(owner, "/manage")).accounts[0].id;
    const transactions = [
      { sourceId: "debit", bookedOn: period.cycleStart, description: "Purchase", amountOre: -450000 },
      { sourceId: "credit", bookedOn: period.cycleEnd, description: "Refund", amountOre: 331 },
    ];
    await call(owner, "/imports", { accountId, transactions });
    assert.equal((await call(owner, "/imports", { accountId, transactions })).imported, 0);
    const defaultSummary = await call(owner);
    assert.equal(defaultSummary.spentOre, 450000);
    assert.equal(defaultSummary.grossSpentOre, 450000);
    assert.equal(defaultSummary.reimbursementsOre, 0);
    await call(owner, "/transactions/category", { accountId, sourceId: "credit", category: "allowance" });
  }
  const summary = await call("brad");
  assert.equal(summary.budgetSource, "planner");
  assert.equal(summary.monthlyOre, 400000);
  assert.equal(summary.spentOre, 449669);
  assert.equal(summary.remainingOre, -49669);
  assert.equal(summary.grossRemainingOre, -50000);
  assert.deepEqual(await bradAllowanceSpending(db, period.cycleStart), {
    cycleStart: period.cycleStart, cycleEnd: period.cycleEnd, spentOre: 449669, transactionCount: 2,
  });
  assert.equal(await bradAllowanceSpending(db, "2026-02-24"), null);
  budgetOre = 450000;
  const updatedBrad = (await call("brad", "/manage")).summary;
  assert.equal(updatedBrad.remainingOre, 331);
  assert.equal(updatedBrad.grossRemainingOre, 0);
  const lottaSummary = await call("lotta");
  assert.equal(lottaSummary.monthlyOre, 300000);
  assert.equal(lottaSummary.grossRemainingOre, -150000);
  await call("brad", "/rules", { pattern: "Purchase", include: false });
  assert.equal((await bradAllowanceSpending(db, period.cycleStart)).spentOre, -331);
  unavailable = true;
  assert.equal((await call("brad")).budgetSource, "planner-unavailable");
  assert.equal((await call("lotta")).spentOre, 449669);
});

test("planner classifies both owners' existing records once, preserves privacy and updates allowance summaries", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [jwk] }));
  const db = database(), period = allowancePeriod();
  const env = { DB: db, VAULT_ACCESS_ISSUER: issuer, VAULT_ACCESS_AUDIENCE: "dev", PLANNER_ACCESS_AUDIENCE: "planner",
    ALLOWANCE_BRAD_EMAIL: "brad@example.test", ALLOWANCE_LOTTA_EMAIL: "lotta@example.test", PLANNER_TRANSACTIONS: "true",
    BUDGET_BILLS: { allowanceBudget: async (owner, cycleStart) => ({ cycleStart, cycleEnd: period.cycleEnd, budgetOre: owner === "brad" ? 400000 : 350000 }) } };
  const brad = await token("brad@example.test", { aud: ["planner"] }), lotta = await token("lotta@example.test", { aud: ["planner"] });
  const call = (assertion, identity, route, body, extra = {}) => plannerTransactions(env, { assertion, identity, route,
    method: body === undefined ? "GET" : "POST", cycleStart: period.cycleStart, body, ...extra });
  assert.equal((await call(await token("brad@example.test"), "brad")).status, 401);
  assert.equal((await call(brad, "lotta", "/accounts", { name: "bad" })).status, 409);
  const accounts = {};
  for (const [owner, jwt] of [["brad", brad], ["lotta", lotta]]) {
    assert.equal((await call(jwt, owner, "/accounts", { name: owner })).status, 200);
    const data = (await call(jwt, owner)).data;
    accounts[owner] = data.accounts[0].id;
    assert.equal(data.identity, owner);
    const transactions = [
      { sourceId: "grocery", bookedOn: period.cycleStart, description: "ICA", amountOre: -120000 },
      { sourceId: "refund", bookedOn: period.cycleEnd, description: "ICA refund", amountOre: 10000 },
      { sourceId: "fuel", bookedOn: period.cycleStart, description: "Circle K", amountOre: -30000 },
      { sourceId: "personal", bookedOn: period.cycleStart, description: "Personal purchase", amountOre: -20000 },
    ];
    assert.equal((await call(jwt, owner, "/imports", { accountId: accounts[owner], transactions })).data.imported, 4);
    assert.equal((await call(jwt, owner, "/imports", { accountId: accounts[owner], transactions })).data.imported, 0);
    const defaultSummary = (await call(jwt, owner)).data.summary;
    assert.equal(defaultSummary.spentOre, 170000);
    assert.equal(defaultSummary.grossSpentOre, 170000);
    assert.equal(defaultSummary.reimbursementsOre, 0);
  }
  assert.deepEqual((await call(brad, "lotta")).data.accounts.map(account => account.name), ["brad"]);
  assert.equal((await call(brad, "brad", "/transactions/category", { accountId: accounts.lotta, sourceId: "grocery", category: "groceries" })).status, 404);
  for (const [owner, jwt] of [["brad", brad], ["lotta", lotta]]) {
    await call(jwt, owner, "/category-rules", { pattern: "ICA", category: "groceries" });
    await call(jwt, owner, "/category-rules", { pattern: "ICA refund", category: "groceries", direction: "credit", amountOre: 10000 });
    await call(jwt, owner, "/transactions/category", { accountId: accounts[owner], sourceId: "fuel", category: "fuel" });
  }
  const aggregate = await householdSpending(db, period.cycleStart);
  assert.deepEqual(aggregate.allowances, { brad: { spentOre: 20000, grossSpentOre: 20000, reimbursementsOre: 0, transactionCount: 4 }, lotta: { spentOre: 20000, grossSpentOre: 20000, reimbursementsOre: 0, transactionCount: 4 } });
  assert.deepEqual(aggregate.categories.groceries, { spentOre: 220000, grossSpentOre: 240000, reimbursementsOre: 20000, transactionCount: 4 });
  assert.deepEqual(aggregate.categories.fuel, { spentOre: 60000, grossSpentOre: 60000, reimbursementsOre: 0, transactionCount: 2 });
  assert.equal(JSON.stringify(aggregate).includes("Circle K"), false);
  await call(brad, "brad", "/transactions/category", { accountId: accounts.brad, sourceId: "grocery", category: "restaurants" });
  assert.equal((await householdSpending(db, period.cycleStart)).categories.restaurants.spentOre, 120000);
  await call(brad, "brad", "/transactions/category", { accountId: accounts.brad, sourceId: "grocery", category: null });
  assert.equal((await householdSpending(db, period.cycleStart)).categories.groceries.spentOre, 220000);
  const almanac = async owner => {
    const url = new URL(pathname, origin);
    return (await handlePersonalAllowance(new Request(url, { headers: { "Cf-Access-Jwt-Assertion": await token(owner + "@example.test") } }), env, url)).json();
  };
  assert.equal((await almanac("brad")).remainingOre, 380000);
  assert.equal((await almanac("lotta")).remainingOre, 330000);
  assert.equal((await almanac("lotta")).transactionsManagedInPlanner, true);

  const dedicatedLotta = await token("lotta@example.test"), dedicatedBrad = await token("brad@example.test");
  const dedicated = (jwt, path = "", body, identity = "lotta", requestOrigin = origin) => allowanceWorker.fetch(
    new Request(origin + "/api/transactions" + path, { method: body === undefined ? "GET" : "POST", headers: {
      ...(jwt ? { "Cf-Access-Jwt-Assertion": jwt } : {}), Origin: requestOrigin, "Content-Type": "application/json", "X-Transaction-Identity": identity,
    }, body: JSON.stringify(body) }), env);
  assert.equal((await dedicated(null)).status, 401);
  assert.equal((await dedicated(dedicatedBrad)).status, 403);
  assert.equal((await dedicated(lotta)).status, 401); // planner JWT has a different audience
  const own = await dedicated(dedicatedLotta);
  assert.equal(own.status, 200);
  assert.match(own.headers.get("Cache-Control"), /no-store/);
  const ownData = await own.json();
  assert.equal(ownData.identity, "lotta");
  assert.equal(ownData.summary.monthlyOre, 350000);
  assert.equal(ownData.summary.budgetSource, "planner");
  assert.equal(ownData.summary.grossRemainingOre, 330000);
  assert.equal(ownData.transactions.length, 4);
  assert.ok(ownData.transactions.every(row => row.accountId === accounts.lotta));
  const categoryChange = { accountId: accounts.lotta, sourceId: "fuel", category: "groceries" };
  assert.equal((await dedicated(dedicatedLotta, "/transactions/category", categoryChange, "brad")).status, 409);
  assert.equal((await dedicated(dedicatedLotta, "/transactions/category", categoryChange, "lotta", "https://elsewhere.test")).status, 403);
  assert.equal((await dedicated(dedicatedLotta, "/transactions/category", { ...categoryChange, accountId: accounts.brad })).status, 404);
  assert.equal((await dedicated(dedicatedLotta, "/transactions/category", categoryChange)).status, 200);
  const updatedAggregate = await householdSpending(db, period.cycleStart);
  assert.equal(updatedAggregate.categories.groceries.spentOre, 250000);
  assert.equal(updatedAggregate.categories.fuel.spentOre, 30000);
  assert.equal((await almanac("lotta")).remainingOre, 330000);
  const newTransaction = [{ sourceId: "dedicated-import", bookedOn: period.cycleStart, description: "Cafe", amountOre: -1234 }];
  const imported = await dedicated(dedicatedLotta, "/imports", { accountId: accounts.lotta, transactions: newTransaction });
  const confirmation = await imported.json();
  assert.equal(confirmation.imported, 1);
  assert.equal(confirmation.accountId, accounts.lotta);
  assert.ok(Number.isFinite(Date.parse(confirmation.importedAt)));
  const latest = (await (await dedicated(dedicatedLotta)).json()).imports[0];
  assert.equal(latest.importedAt, confirmation.importedAt);
  assert.equal(latest.inserted, 1);
  assert.equal(latest.submitted, 1);
  const repeated = await (await dedicated(dedicatedLotta, "/imports", { accountId: accounts.lotta, transactions: newTransaction })).json();
  assert.equal(repeated.imported, 0);
  assert.equal(repeated.submitted, 1);
  const history = (await (await dedicated(dedicatedLotta)).json()).imports;
  assert.equal(history[0].importedAt, repeated.importedAt);
  assert.ok(history.some(entry => entry.importedAt === repeated.importedAt && entry.inserted === 0));
  assert.equal((await almanac("lotta")).remainingOre, 328766);
});

test("exact purchase and explicit credit rules apply independently for both owners, with gross and reimbursement totals", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [jwk] }));
  const db = database(), period = allowancePeriod();
  const env = { DB: db, VAULT_ACCESS_ISSUER: issuer, PLANNER_ACCESS_AUDIENCE: "planner", PLANNER_TRANSACTIONS: "true",
    ALLOWANCE_BRAD_EMAIL: "brad@example.test", ALLOWANCE_LOTTA_EMAIL: "lotta@example.test" };
  const assertions = Object.fromEntries(await Promise.all(["brad", "lotta"].map(async owner => [owner, await token(owner + "@example.test", { aud: ["planner"] })])));
  const call = (owner, route, body) => plannerTransactions(env, { assertion: assertions[owner], identity: owner, route,
    method: body === undefined ? "GET" : "POST", cycleStart: period.cycleStart, body });
  const accounts = {};
  for (const owner of ["brad", "lotta"]) {
    await call(owner, "/accounts", { name: owner });
    accounts[owner] = (await call(owner)).data.accounts[0].id;
    const transactions = [
      ["snus", "ICA KVANTUM MALM", -3700], ["food", "ICA KVANTUM MALM", -10000],
      ["store-credit", "ICA KVANTUM MALM", 3700], ["xbox", "XBOX", -3500],
      ["son", "Swish Xbox", 3500], ["salary", "Incoming transfer", 50000],
    ].map(([sourceId, description, amountOre]) => ({ sourceId, description, amountOre, bookedOn: period.cycleStart }));
    assert.equal((await call(owner, "/imports", { accountId: accounts[owner], transactions })).data.imported, 6);
    const initial = (await call(owner)).data;
    assert.equal(initial.summary.grossSpentOre, 17200);
    assert.equal(initial.summary.reimbursementsOre, 0);
    assert.equal(initial.summary.spentOre, 17200);
    assert.ok(initial.transactions.filter(row => row.amountOre > 0).every(row => row.budgetCategory === "excluded"));
    await call(owner, "/category-rules", { pattern: "ICA KVANTUM MALM", category: "groceries", direction: "debit" });
  }
  const snusRule = { pattern: "ICA", direction: "debit", amountOre: 3700, category: "allowance" };
  assert.equal((await call("brad", "/category-rules", snusRule)).status, 200);
  const byId = async (owner, id) => (await call(owner)).data.transactions.find(row => row.sourceId === id);
  assert.equal((await byId("brad", "snus")).budgetCategory, "allowance");
  assert.equal((await byId("lotta", "snus")).budgetCategory, "groceries");
  assert.equal((await byId("brad", "food")).budgetCategory, "groceries");
  assert.equal((await byId("brad", "store-credit")).budgetCategory, "excluded");
  assert.equal((await call("lotta", "/category-rules", snusRule)).status, 200);
  for (const owner of ["brad", "lotta"]) {
    assert.equal((await call(owner, "/category-rules", { pattern: "ICA", direction: "credit", amountOre: 3700, category: "groceries" })).status, 200);
    assert.equal((await call(owner, "/category-rules", { pattern: "Swish Xbox", direction: "credit", category: "allowance" })).status, 200);
    const result = (await call(owner)).data;
    assert.equal(result.summary.grossSpentOre, 7200);
    assert.equal(result.summary.reimbursementsOre, 3500);
    assert.equal(result.summary.spentOre, 3700);
    assert.equal(result.transactions.find(row => row.sourceId === "salary").budgetCategory, "excluded");
    assert.ok(result.categoryRules.some(rule => rule.pattern === "ica" && rule.direction === "debit" && rule.amountOre === 3700));
    assert.ok(result.categoryRules.some(rule => rule.pattern === "ica" && rule.direction === "credit" && rule.amountOre === 3700));
  }
  const aggregate = await householdSpending(db, period.cycleStart);
  assert.deepEqual(aggregate.categories.groceries, { spentOre: 12600, grossSpentOre: 20000, reimbursementsOre: 7400, transactionCount: 4 });
  assert.equal(aggregate.allowances.brad.spentOre, 3700);
  assert.equal(aggregate.allowances.lotta.spentOre, 3700);
  assert.equal((await call("brad", "/category-rules", { ...snusRule, remove: true })).status, 200);
  assert.equal((await byId("brad", "snus")).budgetCategory, "groceries");
  assert.equal((await byId("brad", "store-credit")).budgetCategory, "groceries");
  assert.equal((await byId("lotta", "snus")).budgetCategory, "allowance");
  await call("brad", "/transactions/category", { accountId: accounts.brad, sourceId: "son", category: "allowance" });
  await call("brad", "/category-rules", { pattern: "Swish Xbox", direction: "credit", category: "excluded" });
  assert.equal((await byId("brad", "son")).budgetCategory, "allowance");
  await call("brad", "/transactions/category", { accountId: accounts.brad, sourceId: "son", category: null });
  assert.equal((await byId("brad", "son")).budgetCategory, "excluded");
  assert.equal((await call("brad", "/category-rules", { ...snusRule, amountOre: -3700 })).status, 400);
});

test("Joint and Loan imports are shared and deduplicated without exposing either personal ledger", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [jwk] }));
  const db = database(), period = allowancePeriod();
  const env = { DB: db, VAULT_ACCESS_ISSUER: issuer, PLANNER_ACCESS_AUDIENCE: "planner", PLANNER_TRANSACTIONS: "true",
    ALLOWANCE_BRAD_EMAIL: "brad@example.test", ALLOWANCE_LOTTA_EMAIL: "lotta@example.test" };
  const assertions = Object.fromEntries(await Promise.all(["brad", "lotta"].map(async owner => [owner, await token(owner + "@example.test", { aud: ["planner"] })])));
  const call = (owner, scope, route, body) => plannerTransactions(env, { assertion: assertions[owner], identity: owner, scope, route,
    method: body === undefined ? "GET" : "POST", cycleStart: period.cycleStart, body });
  const row = (sourceId, amountOre, description) => ({ sourceId, bookedOn: period.cycleStart, description, amountOre });
  const transactions = [row("food", -10000, "ICA"), row("refund", 1000, "ICA refund"), row("transfer", 100000, "Transfer")];
  assert.equal((await call("brad","joint","/imports",{ accountId:"joint", transactions })).data.imported,3);
  assert.equal((await call("lotta","joint","/imports",{ accountId:"joint", transactions })).data.imported,0);
  const joint = (await call("lotta","joint")).data;
  assert.equal(joint.identity,"lotta");
  assert.equal(joint.summary.spentOre,10000);
  assert.equal(joint.transactions.length,3);
  assert.equal((await call("lotta","personal")).data.transactions.length,0);
  assert.equal((await call("lotta","brad")).status,400);
  assert.equal((await call("lotta","loan","/imports",{ accountId:"joint",transactions })).status,404);
  await call("lotta","joint","/category-rules",{pattern:"ICA",category:"groceries"});
  await call("brad","joint","/category-rules",{pattern:"ICA refund",category:"groceries",direction:"credit",amountOre:1000});
  await call("lotta","loan","/imports",{accountId:"loan",transactions:[row("mortgage",-350000,"Mortgage")]});
  await call("brad","loan","/transactions/category",{accountId:"loan",sourceId:"mortgage",category:"bill:123"});
  const result = await householdSpending(db,period.cycleStart);
  assert.equal(result.accounts.joint.spentOre,9000);
  assert.equal(result.accounts.joint.unallocatedCount,0);
  assert.ok(result.accounts.joint.lastImport);
  assert.equal(result.categories.groceries.spentOre,9000);
  assert.equal(result.accounts.loan.spentOre,350000);
  assert.equal(result.bills.loan["bill:123"].spentOre,350000);
  assert.equal(result.allowances.brad.spentOre,0);
  assert.equal(result.allowances.lotta.spentOre,0);
});

test("shared CSV payments reconcile once against each account's saved budget, with ambiguous payments held for review", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [jwk] }));
  const db = database(), period = allowancePeriod();
  const budgets = {
    joint:{budgetOre:100000,items:[
      {category:"bill:netflix",name:"Netflix",plannedOre:21900,paid:true,recordedOre:21900},
      {category:"bill:transfer",name:"Children's payment",plannedOre:10000,paid:true,recordedOre:10000},
    ]},
    loan:{budgetOre:500000,items:[
      {category:"bill:eon",name:"Eon",plannedOre:450000,paid:true,recordedOre:452000},
      {category:"bill:insurance",name:"Swedbank",plannedOre:58000,paid:true,recordedOre:58000},
    ]},
  };
  const env = { DB:db, VAULT_ACCESS_ISSUER:issuer, VAULT_ACCESS_AUDIENCE:"dev", PLANNER_ACCESS_AUDIENCE:"planner", PLANNER_TRANSACTIONS:"true",
    ALLOWANCE_BRAD_EMAIL:"brad@example.test", ALLOWANCE_LOTTA_EMAIL:"lotta@example.test",
    BUDGET_BILLS:{accountBudget:async owner=>budgets[owner]} };
  const jwt = await token("brad@example.test",{aud:["planner"]});
  const call = (scope,route,body) => plannerTransactions(env,{assertion:jwt,identity:"brad",scope,route,
    method:body===undefined?"GET":"POST",cycleStart:period.cycleStart,body,accountBudget:budgets[scope]});
  const row = (sourceId,amountOre,description) => ({sourceId,amountOre,description,bookedOn:period.cycleStart});
  const jointRows = [row("netflix",-21900,"NETFLIX.COM"),row("transfer",-10000,"Internet transfer"),row("food",-15000,"ICA")];
  await call("joint","/imports",{accountId:"joint",transactions:jointRows});
  assert.equal((await call("joint","/imports",{accountId:"joint",transactions:jointRows})).data.imported,0);
  await call("joint","/category-rules",{pattern:"ICA",category:"groceries"});
  await call("loan","/imports",{accountId:"loan",transactions:[row("eon",-452000,"EON AUTOGIRO"),row("insurance1",-58000,"SWEDBANK"),row("insurance2",-58000,"SWEDBANK")]});
  const data = (await call("joint")).data;
  assert.equal(data.transactions.find(row=>row.sourceId==="netflix").categorySource,"reconciled");
  assert.equal(data.transactions.find(row=>row.sourceId==="netflix").recordedPayment,true);
  assert.equal(data.transactions.find(row=>row.sourceId==="transfer").suggestedCategory,"bill:transfer");
  assert.deepEqual(data.reconciliation,{matchedCount:1,matchedOre:21900,pendingCount:1,pendingOre:10000});
  const loan = (await call("loan")).data;
  assert.equal(loan.transactions.find(row=>row.sourceId==="eon").budgetCategory,"bill:eon");
  assert.ok(loan.transactions.filter(row=>row.sourceId.startsWith("insurance")).every(row=>row.budgetCategory==="unallocated"));
  const result = await householdSpending(db,period.cycleStart,budgets);
  assert.equal(result.bills.joint["bill:netflix"].spentOre,21900);
  assert.equal(result.bills.loan["bill:eon"].spentOre,452000);
  assert.equal(result.sharedCategories.loan.unallocated.spentOre,116000);
  assert.equal(result.categories.groceries.spentOre,15000);
  const dedicatedJWT = await token("lotta@example.test");
  const dedicated = await allowanceWorker.fetch(new Request(origin+"/api/transactions?scope=joint&cycleStart="+period.cycleStart,{headers:{"Cf-Access-Jwt-Assertion":dedicatedJWT}}),env);
  assert.equal((await dedicated.json()).reconciliation.matchedCount,1);
  await call("joint","/transactions/category",{accountId:"joint",sourceId:"transfer",category:"bill:transfer"});
  await call("joint","/transactions/category",{accountId:"joint",sourceId:"netflix",category:"excluded"});
  const updated = await householdSpending(db,period.cycleStart,budgets);
  assert.equal(updated.bills.joint["bill:netflix"],undefined);
  assert.equal(updated.bills.joint["bill:transfer"].spentOre,10000);
  assert.equal(updated.accounts.joint.spentOre,25000);
  env.BUDGET_BILLS_OWNER_EMAIL = "brad@example.test";
  env.BUDGET_BILLS.unpaidBills = async () => [
    {name:"Eon",amount:4500,reconciliation:{account:"loan",category:"bill:eon",cycleStart:period.cycleStart}},
    {name:"Swedbank",amount:580,reconciliation:{account:"loan",category:"bill:insurance",cycleStart:period.cycleStart}},
  ];
  const reminders = await handleBudgetBills(new Request(origin+"/api/budget-bills"),env,{access:{getIdentity:async()=>({email:"brad@example.test"})}});
  assert.deepEqual((await reminders.json()).bills,[{name:"Swedbank",amount:580}]);
  budgets.joint.items.push({category:"bill:clothes",name:"Clothes",plannedOre:0,paid:false,recordedOre:null});
  await call("joint","/imports",{accountId:"joint",transactions:[row("clothes",-1000,"Clothes")]});
  await call("joint","/transactions/category",{accountId:"joint",sourceId:"clothes",category:"bill:clothes"});
  const zeroBudget = (await call("joint")).data.transactions.find(row=>row.sourceId==="clothes");
  assert.equal(zeroBudget.reconciliationName,"Clothes");
  assert.equal(zeroBudget.needsReview,undefined);
  budgets.joint.owner = "joint";
  budgets.joint.items.push(
    {category:"bill:amazon",name:"Amazon Prime",plannedOre:6900,paid:true,recordedOre:6900,account:"lotta",accountName:"Lotta personal"},
    {category:"bill:chatgpt",name:"ChatGPT",plannedOre:24900,paid:true,recordedOre:24900,account:"brad",accountName:"Brad personal"},
    {category:"bill:dn",name:"DN",plannedOre:24900,paid:true,recordedOre:24900,account:"lotta",accountName:"Lotta personal"},
  );
  await call("joint","/imports",{accountId:"joint",transactions:[row("amazon",-6900,"Amazon Prime"),row("apple",-24900,"APPLE.COM/BILL")]});
  const acrossAccounts = (await call("joint")).data;
  assert.equal(acrossAccounts.transactions.find(row=>row.sourceId==="amazon").budgetCategory,"unallocated");
  assert.equal(acrossAccounts.transactions.find(row=>row.sourceId==="amazon").suggestedCategory,"bill:amazon");
  assert.equal(acrossAccounts.transactions.find(row=>row.sourceId==="apple").suggestedCategory,undefined);
  await call("joint","/transactions/category",{accountId:"joint",sourceId:"amazon",category:"bill:amazon"});
  await call("joint","/transactions/category",{accountId:"joint",sourceId:"apple",category:"bill:chatgpt"});
  const crossTotals = await householdSpending(db,period.cycleStart,budgets);
  assert.equal(crossTotals.bills.joint["bill:amazon"].spentOre,6900);
  assert.equal(crossTotals.bills.joint["bill:chatgpt"].spentOre,24900);
  env.BUDGET_BILLS.unpaidBills = async () => [{name:"Amazon Prime",amount:69,reconciliation:{account:"lotta",category:"bill:amazon",cycleStart:period.cycleStart}}];
  const crossReminders = await handleBudgetBills(new Request(origin+"/api/budget-bills"),env,{access:{getIdentity:async()=>({email:"brad@example.test"})}});
  assert.deepEqual((await crossReminders.json()).bills,[]);
});

test("personal planned payments leave allowances, rule details identify the winning rule, and both identities remain private", async t => {
  t.mock.method(globalThis,"fetch",async()=>Response.json({keys:[jwk]}));
  const db = database(), period = allowancePeriod();
  const items = [
    {category:"bill:spotify",name:"Spotify",account:"brad",plannedOre:21900,paid:true,recordedOre:21900},
    {category:"bill:amazon",name:"Amazon Prime",account:"lotta",plannedOre:6900,paid:true,recordedOre:6900},
    {category:"bill:utility",name:"Malmö stad",account:"loan",plannedOre:368400,paid:true,recordedOre:368400},
    {category:"bill:chatgpt",name:"ChatGPT",account:"brad",plannedOre:24900,paid:true,recordedOre:24900},
    {category:"bill:dn",name:"DN",account:"lotta",plannedOre:24900,paid:true,recordedOre:24900},
  ];
  const budgets = Object.fromEntries(["brad","lotta","joint","loan"].map(owner=>[owner,{owner,budgetOre:400000,items}]));
  const env = {DB:db,VAULT_ACCESS_ISSUER:issuer,VAULT_ACCESS_AUDIENCE:"dev",PLANNER_ACCESS_AUDIENCE:"planner",PLANNER_TRANSACTIONS:"true",
    ALLOWANCE_BRAD_EMAIL:"brad@example.test",ALLOWANCE_LOTTA_EMAIL:"lotta@example.test",
    BUDGET_BILLS:{accountBudget:async owner=>budgets[owner],allowanceBudget:async(owner,cycleStart)=>({cycleStart,cycleEnd:period.cycleEnd,budgetOre:400000})}};
  const assertions = Object.fromEntries(await Promise.all(["brad","lotta"].map(async owner=>[owner,await token(owner+"@example.test",{aud:["planner"]})])));
  const call = (owner,route,body) => plannerTransactions(env,{assertion:assertions[owner],identity:owner,scope:"personal",route,
    method:body===undefined?"GET":"POST",cycleStart:period.cycleStart,body,personalBudgets:budgets});
  const row = (sourceId,amountOre,description)=>({sourceId,amountOre,description,bookedOn:period.cycleStart});
  const accounts = {};
  for (const owner of ["brad","lotta"]) {
    await call(owner,"/accounts",{name:owner});
    accounts[owner]=(await call(owner)).data.accounts[0].id;
  }
  await call("brad","/imports",{accountId:accounts.brad,transactions:[
    row("spotify",-21900,"Spotify"),row("apple",-24900,"APPLE.COM/BILL"),row("utility",-368400,"MALM_STAD"),row("snus",-3700,"ICA"),row("refund",5000,"APPLE REFUND")
  ]});
  await call("lotta","/imports",{accountId:accounts.lotta,transactions:[row("amazon",-6900,"Amazon Prime"),row("dn",-24900,"Apple.com/bill"),row("personal",-8000,"Personal purchase")]});
  const initial = (await call("brad")).data;
  assert.equal(initial.transactions.find(r=>r.sourceId==="spotify").budgetCategory,"bill:spotify");
  assert.equal(initial.summary.grossSpentOre,397000);
  assert.equal(initial.accountBudget.owner,"brad");
  assert.ok((await call("lotta")).data.transactions.every(r=>r.accountId===accounts.lotta));
  assert.equal((await call("lotta","/transactions/category",{accountId:accounts.brad,sourceId:"apple",category:"bill:chatgpt"})).status,404);
  await call("brad","/category-rules",{pattern:"apple",category:"allowance"});
  await call("brad","/category-rules",{pattern:"apple",amountOre:24900,category:"bill:chatgpt"});
  await call("brad","/category-rules",{pattern:"malm_stad",category:"bill:utility"});
  await call("lotta","/transactions/category",{accountId:accounts.lotta,sourceId:"dn",category:"bill:dn"});
  const applied = (await call("brad")).data;
  const apple = applied.transactions.find(r=>r.sourceId==="apple");
  assert.equal(apple.appliedRulePattern,"apple");
  assert.equal(apple.appliedRuleAmountOre,24900);
  assert.equal(apple.budgetCategory,"bill:chatgpt");
  assert.equal(applied.transactions.find(r=>r.sourceId==="utility").appliedRulePattern,"malm_stad");
  assert.equal(applied.summary.grossSpentOre,3700);
  await call("brad","/transactions/category",{accountId:accounts.brad,sourceId:"apple",category:"allowance"});
  const override = (await call("brad")).data.transactions.find(r=>r.sourceId==="apple");
  assert.equal(override.categorySource,"manual");
  assert.equal(override.overriddenRulePattern,"apple");
  assert.equal(override.appliedRulePattern,null);
  await call("brad","/transactions/category",{accountId:accounts.brad,sourceId:"apple",category:null});
  await call("brad","/category-rules",{pattern:"apple.com",direction:"debit",amountOre:24900,category:"bill:chatgpt",previous:{pattern:"apple",direction:"debit",amountOre:24900}});
  const edited = (await call("brad")).data;
  assert.equal(edited.transactions.find(r=>r.sourceId==="apple").appliedRulePattern,"apple.com");
  assert.ok(!edited.categoryRules.some(rule=>rule.pattern==="apple"&&rule.amountOre===24900));
  await call("brad","/transactions/category",{accountId:accounts.brad,sourceId:"refund",category:"bill:chatgpt"});
  const aggregate = await householdSpending(db,period.cycleStart,budgets);
  assert.equal(aggregate.allowances.brad.grossSpentOre,3700);
  assert.equal(aggregate.allowances.lotta.grossSpentOre,8000);
  assert.equal(aggregate.bills.brad["bill:spotify"].spentOre,21900);
  assert.equal(aggregate.bills.brad["bill:chatgpt"].spentOre,19900);
  assert.equal(aggregate.bills.brad["bill:utility"].spentOre,368400);
  assert.equal(aggregate.bills.lotta["bill:amazon"].spentOre,6900);
  assert.equal(aggregate.bills.lotta["bill:dn"].spentOre,24900);
  for (const owner of ["brad","lotta"]) {
    const url = new URL(pathname,origin);
    const response = await handlePersonalAllowance(new Request(url,{headers:{"Cf-Access-Jwt-Assertion":await token(owner+"@example.test")}}),env,url);
    assert.equal((await response.json()).grossSpentOre,aggregate.allowances[owner].grossSpentOre);
  }
  const privateLotta = await allowanceWorker.fetch(new Request(origin+"/api/transactions?cycleStart="+period.cycleStart,{headers:{"Cf-Access-Jwt-Assertion":await token("lotta@example.test")}}),env);
  const privateData = await privateLotta.json();
  assert.equal(privateData.accountBudget.owner,"lotta");
  assert.equal(privateData.summary.grossSpentOre,8000);
  assert.equal(privateData.reconciliation.matchedCount,2);
});

test("grouped exact rules distribute identical payments once per expense and split payments still aggregate", async t => {
  t.mock.method(globalThis,"fetch",async()=>Response.json({keys:[jwk]}));
  const db = database(), period = allowancePeriod();
  const budget={owner:"loan",budgetOre:1000000,items:[
    {category:"bill:brad",name:"Brad union",account:"loan",plannedOre:16000,paid:true,recordedOre:16000},
    {category:"bill:lotta",name:"Lotta union",account:"loan",plannedOre:16000,paid:true,recordedOre:16000},
    {category:"bill:mortgage",name:"Bolån 1",account:"loan",plannedOre:791200,paid:true,recordedOre:791200},
  ]};
  const env = {DB:db,VAULT_ACCESS_ISSUER:issuer,PLANNER_ACCESS_AUDIENCE:"planner",PLANNER_TRANSACTIONS:"true",
    ALLOWANCE_BRAD_EMAIL:"brad@example.test",ALLOWANCE_LOTTA_EMAIL:"lotta@example.test"};
  const jwt = await token("brad@example.test",{aud:["planner"]});
  const call = (route,body,cycleStart=period.cycleStart) => plannerTransactions(env,{assertion:jwt,identity:"brad",scope:"loan",route,
    method:body===undefined?"GET":"POST",cycleStart,accountBudget:budget,body});
  const groupRule = {pattern:"unak",direction:"debit",amountOre:16000,category:"bill:brad",additionalCategories:["bill:lotta"]};
  assert.equal((await call("/category-rules",groupRule)).status,200);
  assert.equal((await call("/category-rules",{...groupRule,amountOre:null})).status,400);
  assert.equal((await call("/category-rules",{...groupRule,additionalCategories:["bill:brad"]})).status,400);
  const row = (sourceId,amountOre,description,bookedOn=period.cycleStart)=>({sourceId,amountOre,description,bookedOn});
  const first = row("union-1",-16000,"UNAK"), second = row("union-2",-16000,"UNAK"), third = row("union-3",-16000,"UNAK");
  await call("/imports",{accountId:"loan",transactions:[first]});
  let data=(await call()).data;
  assert.equal(data.transactions[0].budgetCategory,"bill:brad");
  assert.deepEqual(data.categoryRules[0].groupTargets,["bill:brad","bill:lotta"]);
  await call("/imports",{accountId:"loan",transactions:[first,second]});
  data=(await call()).data;
  assert.equal(data.transactions.find(r=>r.sourceId==="union-1").budgetCategory,"bill:brad");
  assert.equal(data.transactions.find(r=>r.sourceId==="union-2").budgetCategory,"bill:lotta");
  await call("/imports",{accountId:"loan",transactions:[third,row("loan-1",-636500,"Överföring lån"),row("loan-2",-143900,"Överföring lån")]});
  await call("/category-rules",{pattern:"överföring lån",amountOre:636500,category:"bill:mortgage"});
  await call("/category-rules",{pattern:"överföring lån",amountOre:143900,category:"bill:mortgage"});
  data=(await call()).data;
  assert.equal(data.transactions.filter(r=>r.groupLimitReached).length,1);
  const totals=await householdSpending(db,period.cycleStart,{loan:budget});
  assert.equal(totals.bills.loan["bill:brad"].spentOre,16000);
  assert.equal(totals.bills.loan["bill:lotta"].spentOre,16000);
  assert.equal(totals.bills.loan["bill:mortgage"].spentOre,780400);
  assert.equal(totals.bills.loan["bill:mortgage"].transactionCount,2);
  assert.equal(totals.sharedCategories.loan.unallocated.spentOre,16000);
  // An existing manual allocation reserves Lotta's expense, and does not
  // consume another slot when the group rule is evaluated.
  await call("/transactions/category",{accountId:"loan",sourceId:"union-1",category:"bill:lotta"});
  data=(await call()).data;
  assert.equal(data.transactions.find(r=>r.sourceId==="union-1").categorySource,"manual");
  assert.equal(data.transactions.find(r=>r.sourceId==="union-2").budgetCategory,"bill:brad");
  assert.equal(data.transactions.find(r=>r.sourceId==="union-3").groupLimitReached,true);
  const next=allowancePeriod(new Date(period.cycleEnd+"T12:00:00Z").getTime()+86400000);
  await call("/imports",{accountId:"loan",transactions:[row("next-1",-16000,"UNAK",next.cycleStart),row("next-2",-16000,"UNAK",next.cycleStart)]});
  const nextData=(await call(undefined,undefined,next.cycleStart)).data;
  assert.deepEqual(nextData.transactions.map(r=>r.budgetCategory).sort(),["bill:brad","bill:lotta"]);
  await call("/category-rules",{...groupRule,remove:true});
  assert.ok(!(await call()).data.categoryRules.some(rule=>rule.pattern==="unak"));
});
