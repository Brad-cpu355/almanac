import { renderElpatron } from "./elpatron-comparison.mjs?v=1";
import { createDeviceInventory } from "./device-inventory.mjs?v=4";
import { createMonthlyBreakdown } from "./monthly-breakdown.mjs?v=3";
import { renderMonthlyCop } from "./monthly-cop.mjs?v=2";
import { renderBillInsights, renderVillaComparison } from "./energy-insights.mjs?v=2";
import { renderBillOverlay } from "./monthly-usage.mjs?v=12";

const currency = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const quantity = new Intl.NumberFormat("en-GB");
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

const shortMonth = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const stockholmMonth = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "2-digit", timeZone: "Europe/Stockholm" });
const percentage = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 });

function amount(ore) {
  return `${currency.format(ore / 100)} kr`;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderBills(list, bills) {
  const max = Math.max(1, ...bills.map(bill => bill.fixed + bill.variable));
  list.replaceChildren(...bills.map(bill => {
    const row = element("li");
    const heading = element("div", "", "analysis-bill-heading");
    heading.append(
      element("h3", monthLabel.format(new Date(`${bill.month}-01T00:00:00Z`))),
      element("strong", amount(bill.bill))
    );
    const rate = bill.ratePerKwh === null ? "–" : `${amount(bill.ratePerKwh)}/kWh`;
    const usage = element("p", `${quantity.format(bill.kwh)} kWh · ${rate} all-in`);
    const track = element("div", "", "analysis-bill-track");
    track.setAttribute("aria-hidden", "true");
    const portions = element("div", "", "analysis-bill-portions");
    for (const [label, value, type] of [
      ["Fixed charges", bill.fixed, "fixed"],
      ["Usage-based charges", bill.variable, "variable"]
    ]) {
      const bar = element("span", "", `analysis-bill-${type}`);
      bar.style.width = `${value / max * 100}%`;
      track.append(bar);
      portions.append(element("span", `${label}: ${amount(value)}`, `analysis-bill-key-${type}`));
    }
    if (bill.rounding) {
      const sign = bill.rounding > 0 ? "+" : "−";
      portions.append(element("span", `Rounding: ${sign}${amount(Math.abs(bill.rounding))}`));
    }
    row.append(heading, usage, track, portions);
    return row;
  }));
}

function readingParts(heating, hotWater) {
  const total = heating + hotWater;
  const heatingShare = total ? Math.round(heating / total * 1000) / 1000 : null;
  const hotWaterShare = heatingShare === null ? null : 1 - heatingShare;
  return [
    { kwh: heating, color: "heating", label: "Space heating", share: heatingShare },
    { kwh: hotWater, color: "hot-water", label: "Hot water", share: hotWaterShare }
  ];
}

function partLabel({ kwh, color, label, share }) {
  const split = share === null ? "" : ` (${percentage.format(share)})`;
  return element("span", `${label}: ${quantity.format(kwh)} kWh${split}`, `analysis-key-${color}`);
}

export function summarizeHeatingYearToDate(readings, now = new Date()) {
  const parts = stockholmMonth.formatToParts(now);
  const year = parts.find(part => part.type === "year").value;
  const month = parts.find(part => part.type === "month").value;
  const latest = `${year}-${month}`;
  const included = readings.filter(reading => reading.month.startsWith(`${year}-`) && reading.month <= latest);
  return {
    year,
    months: included.map(reading => reading.month).sort(),
    heating: included.reduce((sum, reading) => sum + reading.heating, 0),
    hotWater: included.reduce((sum, reading) => sum + reading.hotWater, 0)
  };
}

function renderYearToDate(summary, readings) {
  const { year, months, heating, hotWater } = summarizeHeatingYearToDate(readings);
  const included = months.map(month => shortMonth.format(new Date(`${month}-01T00:00:00Z`)));
  const [first] = months;
  const last = months.at(-1);
  const range = months.length > 1 && Number(last.slice(5)) - Number(first.slice(5)) + 1 === months.length
    ? `${included[0]}–${included.at(-1)}` : included.join(", ");
  summary.querySelector("h3").textContent = `${year} year to date`;
  summary.querySelector(".analysis-heating-ytd-period").textContent = months.length
    ? `Recorded months: ${range}` : "No readings for this year yet.";
  summary.querySelector(".analysis-heating-ytd-total").textContent = months.length
    ? `${quantity.format(heating + hotWater)} kWh total` : "";
  summary.querySelector(".analysis-bill-portions").replaceChildren(
    ...(months.length ? readingParts(heating, hotWater).map(partLabel) : [])
  );
}

function renderChart(list, readings) {
  const scale = Math.max(1, ...readings.map(({ heating, hotWater }) => heating + hotWater));
  list.replaceChildren(...readings.map(({ month, heating, hotWater }) => {
    const row = element("li");
    const track = element("div", "", "analysis-bill-track");
    track.setAttribute("aria-hidden", "true");
    const values = element("div", "", "analysis-bill-portions");
    for (const part of readingParts(heating, hotWater)) {
      const bar = element("span", "", `analysis-${part.color}`);
      bar.style.width = `${part.kwh / scale * 100}%`;
      track.append(bar);
      values.append(partLabel(part));
    }
    row.append(element("h3", monthLabel.format(new Date(`${month}-01T00:00:00Z`))), track, values);
    return row;
  }));
}


const syncDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
  timeZone: "Europe/Stockholm", timeZoneName: "short"
});

function showSyncTime(id, timestamp) {
  const stamp = document.getElementById(id);
  stamp.hidden = !Number.isSafeInteger(timestamp);
  if (stamp.hidden) {
    stamp.replaceChildren();
    return;
  }
  const time = element("time", syncDate.format(timestamp));
  time.dateTime = new Date(timestamp).toISOString();
  stamp.replaceChildren(document.createTextNode("Last synced "), time);
}

const data = document.getElementById("analysis-saved-details");
let snapshot = JSON.parse(data.textContent);
const billing = document.getElementById("analysis-monthly-costs");
const renderBreakdown = createMonthlyBreakdown(document.getElementById("monthly-energy-breakdown"));
const renderInventory = createDeviceInventory(document.getElementById("device-inventory"));

const section = document.getElementById("analysis-heating-usage");
const kind = document.getElementById("analysis-heating-kind");
const summary = section.querySelector(".analysis-heating-ytd");
const note = section.querySelector(".analysis-heating-note");
const chartTitle = section.querySelector(".heating-breakdown-title");
const list = section.querySelector(".heating-breakdown ul");

function updateHeating() {
  const selected = snapshot.heating.filter(reading => reading.kind === kind.value);
  showSyncTime('analysis-heating-sync', snapshot.syncTimes?.[kind.value]);
  summary.hidden = !selected.length;
  if (selected.length) renderYearToDate(summary, selected);
  chartTitle.textContent = `${kind.options[kind.selectedIndex].text} (kWh)`;
  note.hidden = selected.length > 0;
  renderChart(list, selected);
}
function renderDetails() {
  showSyncTime("analysis-last-sync", snapshot.syncTimes?.latest);
  showSyncTime("analysis-bills-sync", snapshot.syncTimes?.bill);
  billing.querySelector(".analysis-bills-empty").hidden = snapshot.bills.length > 0;
  renderBills(billing.querySelector(".analysis-bills"), snapshot.bills);
  renderBillOverlay(document.getElementById("bill-overlay"), snapshot.bills);
  renderBillInsights(document.querySelector(".energy-insights"), snapshot.bills);
  renderVillaComparison(document.querySelector(".energy-insights"), snapshot.villaComparison);
  renderMonthlyCop(document.getElementById("monthly-cop"), snapshot.heating);
  renderBreakdown(snapshot);
  renderInventory(snapshot);
  renderElpatron(document.getElementById("elpatron-comparison"),snapshot.elpatronPeriods,snapshot.bills);
  updateHeating();
}
kind.value = snapshot.heating.find(reading => reading.kind === "electricity")?.kind ?? snapshot.heating[0]?.kind ?? "electricity";
kind.addEventListener("change", updateHeating);
renderDetails();

let loading = false;
async function refreshDetails() {
  if (loading) return;
  loading = true;
  try {
    const response = await fetch("/home-energy/analysis/?details=1", { cache: "no-store" });
    if (!response.ok) return;
    const updated = await response.json();
    if (JSON.stringify(updated) !== JSON.stringify(snapshot)) {
      snapshot = updated;
      renderDetails();
    }
  } catch {
    // Keep the last known totals if the connection briefly drops.
  } finally {
    loading = false;
  }
}
window.addEventListener("focus", refreshDetails);
window.addEventListener("pageshow", refreshDetails);
window.setInterval(() => { if (!document.hidden) void refreshDetails(); }, 20000);

