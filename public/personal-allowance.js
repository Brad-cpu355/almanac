import { parseAllowanceCsv } from "./allowance-csv.js";

const endpoint = "/api/personal-allowance";
const manager = document.getElementById("allowanceManager");
const panel = document.getElementById("personalAllowance");
const find = id => document.getElementById(id);
const status = find("allowanceStatus");
const content = find("allowancePrivate");
const totals = find("allowanceTotals");
const headerBalance = find("allowanceHeaderBalance");
const allTransactions = find("allowanceAllTransactions");
const updates = typeof BroadcastChannel === "function" ? new BroadcastChannel("personal-allowance") : null;
const money = new Intl.NumberFormat("sv-SE", { style: "currency", currency: "SEK" });
const amount = ore => money.format(ore / 100);
const pageSize = 200;
const plannerTransactionsUrl = "https://family-budget-planner.brad11man.workers.dev/#transactions";
const lottaTransactionsUrl = "https://almanac-allowance.brad11man.workers.dev/transactions";
const transactionsUrl = owner => owner === "lotta" ? lottaTransactionsUrl : plannerTransactionsUrl;

let identity;
let revision = 0;
let offset = 0;
let busy = false;
let renderedManagement;

function clear() {
  revision++;
  identity = undefined;
  offset = 0;
  renderedManagement = undefined;
  totals.textContent = "";
  if (panel) panel.hidden = true;
  if (headerBalance) {
    headerBalance.hidden = true;
    headerBalance.textContent = "";
    delete headerBalance.dataset.balance;
  }
  if (!manager) return;
  allTransactions.checked = false;
  busy = false;
  status.textContent = "";
  content.hidden = true;
  if (find("allowancePlanner")) find("allowancePlanner").hidden = true;
  find("allowanceSettings").hidden = false;
  if (find("allowanceManagementControls")) find("allowanceManagementControls").hidden = false;
  manager.querySelectorAll("form").forEach(form => form.reset());
  find("allowanceImport").elements.accountId.replaceChildren();
  for (const id of ["allowanceRules", "allowanceTransactions", "allowanceImports"]) {
    find(id).replaceChildren();
  }
}

async function api(route = "", options = {}) {
  let response;
  let result;
  try {
    response = await fetch(endpoint + route, {
      ...options, cache: "no-store", credentials: "same-origin", redirect: "error",
    });
    result = await response.json();
  } catch {
    const error = new Error("Could not verify the connection to Almanac. Sign in again if your session expired.");
    error.checkSession = true;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(result.error || "The allowance request failed.");
    error.checkSession = [401, 403, 409].includes(response.status);
    throw error;
  }
  return result;
}

function renderList(id, entries, describe, action) {
  find(id).replaceChildren(...entries.map(entry => {
    const item = document.createElement("li");
    item.textContent = describe(entry);
    if (action) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Remove";
      button.addEventListener("click", () => action(entry));
      item.append(button);
    }
    return item;
  }));
}

function showManagement(summary, data) {
  find("allowanceSettings").elements.monthly.value = summary.monthlyOre === null ? "" : summary.monthlyOre / 100;
  find("allowanceSettings").hidden = !!summary.budgetSource;
  const planner = find("allowancePlanner");
  if (planner) {
    planner.hidden = !summary.budgetSource;
    find("allowancePlannerStatus").textContent = data.transactionsManagedInPlanner ? (data.identity === "lotta" ? "Import and categorise transactions on your private Transactions page." : "Import and categorise transactions in the Financial Planner.") : summary.budgetSource === "planner" ?
      "Your allowance is linked to the Financial Planner for this pay cycle." :
      "The Financial Planner is unavailable. Showing your previous standalone allowance.";
    const link = find("allowancePlannerLink");
    if (link) {
      link.href = data.transactionsManagedInPlanner ? transactionsUrl(data.identity) : "https://family-budget-planner.brad11man.workers.dev/";
      link.textContent = data.transactionsManagedInPlanner ? "Open Transactions" : "Manage budget in the Financial Planner";
    }
  }
  const controls = find("allowanceManagementControls");
  if (controls) controls.hidden = !!data.transactionsManagedInPlanner;
  const names = new Map(data.accounts.map(account => [account.id, account.name]));
  const select = find("allowanceImport").elements.accountId;
  const previousAccount = select.value;
  select.replaceChildren(...data.accounts.map(account => new Option(account.name, account.id)));
  if (names.has(previousAccount)) select.value = previousAccount;
  renderList("allowanceRules", data.rules, row => row.pattern + " · " + (row.include ? "Include" : "Exclude"),
    row => save("/rules", { pattern: row.pattern, remove: true }));
  renderList("allowanceTransactions", data.transactions, row =>
    [row.bookedOn, names.get(row.accountId), row.description, amount(row.amountOre),
      ...(row.counted ? [] : ["Outside this allowance total"])].join(" · "),
    row => save("/transactions/remove", { accountId: row.accountId, sourceId: row.sourceId }));
  renderList("allowanceImports", data.imports, row =>
    [new Date(row.importedAt).toLocaleString(), names.get(row.accountId), row.inserted + " of " + row.submitted + " imported"].join(" · "));
  find("allowancePrevious").disabled = offset === 0;
  find("allowanceNext").disabled = data.transactions.length < pageSize;
  content.hidden = false;
}

async function refresh(reload = false) {
  if (document.hidden || busy) return;
  let version = ++revision;
  try {
    const loadManagement = () => api("/manage?offset=" + offset + "&all=" + Number(allTransactions.checked));
    let data = manager ? await loadManagement() : null;
    let summary = data ? data.summary : await api();
    const currentIdentity = data ? data.identity : summary.identity;
    if (version !== revision) return;
    if (identity !== currentIdentity) {
      const needsFirstPage = manager && (offset !== 0 || allTransactions.checked);
      clear();
      version = revision;
      reload = true;
      if (needsFirstPage) {
        data = await loadManagement();
        if (version !== revision || data.identity !== currentIdentity) return;
        summary = data.summary;
      }
    }
    if (data) {
      const snapshot = JSON.stringify(data);
      if (reload || renderedManagement !== snapshot) showManagement(summary, data);
      renderedManagement = snapshot;
    }
    identity = currentIdentity;
    totals.textContent = summary.cycleStart + " to " + summary.cycleEnd + " · " +
      (Number.isSafeInteger(summary.grossSpentOre) && Number.isSafeInteger(summary.reimbursementsOre) ?
        amount(summary.grossSpentOre) + " gross spending · " + amount(summary.reimbursementsOre) + " reimbursements · " : "") +
      amount(summary.spentOre) + " net spending";
    if (summary.budgetSource === "planner") totals.append(" · " + amount(summary.monthlyOre) + " planner budget");
    else if (summary.budgetSource === "planner-unavailable") totals.append(" · Planner unavailable");
    const ore = summary.grossRemainingOre;
    if (Number.isSafeInteger(ore)) {
      const remaining = headerBalance ?? document.createElement("strong");
      remaining.className = "allowance-balance";
      remaining.dataset.balance = ore < 0 ? "over" : "under";
      remaining.textContent = amount(Math.abs(ore)) + (ore < 0 ? " gross spending over allowance" : " remaining before reimbursements");
      if (headerBalance) headerBalance.hidden = false;
      else totals.append(" · ", remaining);
    } else if (headerBalance) {
      headerBalance.hidden = true;
      headerBalance.textContent = "";
      delete headerBalance.dataset.balance;
    }
    if (panel) panel.hidden = false;
    const manageLink = find("allowanceManageLink");
    if (manageLink) {
      manageLink.href = summary.transactionsManagedInPlanner ? transactionsUrl(summary.identity) : "/personal-allowance.html";
      manageLink.textContent = summary.transactionsManagedInPlanner ? (summary.identity === "lotta" ? "Manage my transactions" : "Manage transactions in Financial Planner") : "Manage personal allowance";
    }
  } catch {
    if (version !== revision) return;
    clear();
    if (status) status.textContent = "Sign in with an authorised account to view personal allowance.";
  }
}

async function save(route, readBody) {
  if (busy || !identity || document.hidden) return;
  busy = true;
  const version = ++revision;
  const expectedIdentity = identity;
  let saved = false;
  try {
    const body = typeof readBody === "function" ? await readBody() : readBody;
    if (version !== revision) return;
    const result = await api(route, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Allowance-Identity": expectedIdentity },
      body: JSON.stringify(body),
    });
    updates?.postMessage("saved");
    if (version !== revision) return;
    saved = true;
    if (route === "/imports") find("allowanceImport").elements.file.value = "";
    status.textContent = result.submitted === undefined ? "Saved." :
      result.imported + " of " + result.submitted + " imported.";
  } catch (error) {
    if (version !== revision) return;
    if (error.checkSession) {
      // Hide the old view while rechecking which login is active.
      clear();
      await refresh();
      if (identity === expectedIdentity) status.textContent = error.message;
      return;
    }
    status.textContent = error.message || "Could not save.";
  } finally {
    if (version === revision) {
      busy = false;
      if (saved) {
        if (["/imports", "/transactions/remove", "/rules"].includes(route)) offset = 0;
        await refresh(true);
      }
    }
  }
}

if (manager) {
  allTransactions.addEventListener("change", () => {
    offset = 0;
    refresh(true);
  });
  for (const [id, route, build] of [
    ["allowanceSettings", "/settings", fields => ({ monthlyOre: Math.round(Number(fields.monthly.value) * 100) })],
    ["allowanceAccount", "/accounts", fields => ({ name: fields.name.value })],
    ["allowanceRule", "/rules", fields => ({ pattern: fields.pattern.value, include: fields.include.value === "true" })],
    ["allowanceImport", "/imports", async fields => {
      const accountId = fields.accountId.value;
      const file = fields.file.files[0];
      if (!file || file.size > 1_000_000) throw new Error("Choose a CSV or JSON file smaller than 1 MB.");
      if (/\.json$/i.test(file.name)) {
        return { accountId, transactions: JSON.parse(await file.text()) };
      }
      if (!/\.(csv|tsv)$/i.test(file.name)) throw new Error("Choose a CSV, TSV or JSON file.");
      const bytes = await file.arrayBuffer();
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        text = new TextDecoder("windows-1252").decode(bytes);
      }
      return { accountId, transactions: await parseAllowanceCsv(text) };
    }],
  ]) {
    find(id).addEventListener("submit", event => {
      event.preventDefault();
      save(route, () => build(event.currentTarget.elements));
    });
  }
  for (const [id, step] of [["allowancePrevious", -pageSize], ["allowanceNext", pageSize]]) {
    find(id).addEventListener("click", () => {
      if (busy) return;
      offset = Math.max(0, offset + step);
      refresh(true);
    });
  }
}

document.addEventListener("visibilitychange", () => document.hidden ? clear() : refresh());
window.addEventListener("focus", () => refresh());
window.addEventListener("pagehide", clear);
window.addEventListener("pageshow", () => refresh());
updates?.addEventListener("message", () => refresh());
setInterval(() => refresh(), 60_000);
refresh();
