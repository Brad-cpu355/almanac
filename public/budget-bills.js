const panel = document.getElementById("budgetBills");
const dueCount = document.getElementById("budgetBillsCount");
const overdueCount = document.getElementById("budgetBillsOverdue");
const list = document.getElementById("budgetBillsList");
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const amountFormat = new Intl.NumberFormat("sv-SE", { style: "currency", currency: "SEK" });
let revision = 0;

function clearBills() {
  revision++;
  panel.hidden = true;
  list.replaceChildren();
  dueCount.textContent = "";
  overdueCount.textContent = "";
}

function showBills(bills) {
  const overdue = bills.filter(bill => bill.overdue).length;
  const upcoming = bills.length - overdue;
  dueCount.textContent = upcoming + " due in the next 7 days";
  overdueCount.textContent = overdue ? overdue + " overdue" : "";
  const rows = bills.map(bill => {
    const row = document.createElement("div");
    row.className = "budget-bill" + (bill.overdue ? " budget-bill-overdue" : "");
    const name = document.createElement("strong");
    name.textContent = bill.name;
    const amount = document.createElement("strong");
    amount.textContent = amountFormat.format(bill.amount);
    const detail = document.createElement("small");
    detail.textContent = [
      dateFormat.format(new Date(bill.dueDate + "T00:00:00Z")), bill.account,
      bill.overdue ? "Overdue" : "",
    ].filter(Boolean).join(" · ");
    row.append(name, amount, detail);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No bills to pay.";
    rows.push(empty);
  }
  list.replaceChildren(...rows);
  panel.hidden = false;
}

async function refreshBills() {
  if (document.hidden) return;
  const version = ++revision;
  try {
    const response = await fetch("/api/budget-bills", { cache: "no-store", redirect: "error" });
    if (version !== revision) return;
    if (response.status === 503) {
      clearBills();
      dueCount.textContent = "Temporarily unavailable";
      panel.hidden = false;
      return;
    }
    if (!response.ok) return clearBills();
    const { bills } = await response.json();
    if (version === revision && !document.hidden) showBills(bills);
  } catch {
    if (version === revision) clearBills();
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearBills();
  else refreshBills();
});
window.addEventListener("pagehide", clearBills);
window.addEventListener("pageshow", refreshBills);
window.addEventListener("focus", refreshBills);
setInterval(refreshBills, 120_000);
if (document.readyState === "complete") refreshBills();
