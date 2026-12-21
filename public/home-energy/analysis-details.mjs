import { renderElpatron } from "./elpatron-comparison.mjs?v=5";
import { createDeviceInventory } from "./device-inventory.mjs?v=8";
import { createMonthlyBreakdown } from "./monthly-breakdown.mjs?v=3";
import { renderMonthlyCop } from "./monthly-cop.mjs?v=2";
import { renderBillInsights, renderVillaComparison } from "./energy-insights.mjs?v=3";
import { renderBillOverlay } from "./monthly-usage.mjs?v=13";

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
let detailsRevision = 0;
const billing = document.getElementById("analysis-monthly-costs");
const insightsForm = document.getElementById("energy-insights-form");
const notes = document.getElementById("energy-insights-notes");
let lastServerNotes = "";
const elpatronForm = document.getElementById("elpatron-form");
const householdForm = document.getElementById("eon-household-form");

function localDateTime(ms) {
  const local = new Date(ms);
  return new Date(ms-local.getTimezoneOffset()*60000).toISOString().slice(0,16);
}

function updatePeriodOptions() {
  const select=elpatronForm.elements.period;
  const previous=select.value;
  select.replaceChildren(new Option("New period",""),...snapshot.elpatronPeriods.map(period=>
    new Option(localDateTime(period.start).replace("T"," ")+" · "+period.mode.toUpperCase(),period.id)));
  if(snapshot.elpatronPeriods.some(period=>period.id===previous))select.value=previous;
}

function populatePeriod() {
  const fields=elpatronForm.elements;
  const period=snapshot.elpatronPeriods.find(period=>period.id===fields.period.value);
  fields.start.value=period?localDateTime(period.start):"";
  fields.start.readOnly=Boolean(period);
  fields.end.value=period?localDateTime(period.end):"";
  fields.mode.value=period?.mode??"off";
  fields.heatingKwh.value=period?.heatingKwh??"";
  fields.indoor.value=period?.indoor??19;
  fields.outdoor.value=period?.outdoor??"";
}

async function saveDashboardEdit(body) {
  const response=await fetch("/api/energy-dashboard-edit",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"Unable to save.");
  return result;
}

insightsForm.addEventListener("submit",async event=>{
  event.preventDefault();
  const status=document.getElementById("energy-insights-status");
  const button=insightsForm.querySelector("button");
  button.disabled=true;
  const value=notes.value;
  try {
    await saveDashboardEdit({operation:"insights",notes:value});
    lastServerNotes=value;
    snapshot.insightNotes=value;
    status.textContent="Observations saved.";
  }catch(error){status.textContent=error.message;}
  finally{button.disabled=false;}
});

elpatronForm.elements.period.addEventListener("change",populatePeriod);
elpatronForm.addEventListener("submit",async event=>{
  event.preventDefault();
  const fields=elpatronForm.elements;
  const button=elpatronForm.querySelector("button");
  const status=elpatronForm.querySelector(".energy-breakdown-save-status");
  button.disabled=true;
  try {
    const existing=snapshot.elpatronPeriods.find(period=>period.id===fields.period.value);
    const start=existing?.start??new Date(fields.start.value).getTime();
    const end=existing&&fields.end.value===localDateTime(existing.end)?existing.end:new Date(fields.end.value).getTime();
    const result=await saveDashboardEdit({operation:"elpatron",start,end,
      mode:fields.mode.value,heatingKwh:Number(fields.heatingKwh.value),indoor:Number(fields.indoor.value),
      outdoor:fields.outdoor.value===""?null:Number(fields.outdoor.value)});
    snapshot.elpatronPeriods=[...snapshot.elpatronPeriods.filter(period=>period.id!==result.period.id),result.period].sort((a,b)=>a.start-b.start);
    renderElpatron(document.getElementById("elpatron-comparison"),snapshot.elpatronPeriods,snapshot.bills,snapshot.householdReadings,snapshot.householdTotals);
    updatePeriodOptions();
    fields.period.value=result.period.id;
    populatePeriod();
    status.textContent="Measurement saved. Comparison updated.";
  }catch(error){status.textContent=error.message;}
  finally{button.disabled=false;}
});
householdForm.elements.date.addEventListener("change", () => {
  const fields = householdForm.elements;
  const reading = (snapshot.householdReadings ?? []).find(row => row.date === fields.date.value);
  fields.kwh.value = reading?.kwh ?? "";
  fields.outdoor.value = reading?.outdoor ?? "";
  fields.ecodanKwh.value = reading?.ecodanKwh ?? "";
  fields.mode.value = reading?.mode ?? "off";
  fields.quality.value = reading?.quality ?? "meter";
});
householdForm.addEventListener("submit", async event => {
  event.preventDefault();
  const fields = householdForm.elements;
  const button = householdForm.querySelector("button");
  const status = householdForm.querySelector("[role=status]");
  button.disabled = true;
  try {
    const {reading} = await saveDashboardEdit({operation:"eon-household",date:fields.date.value,kwh:fields.kwh.valueAsNumber,outdoor:fields.outdoor.value === "" ? null : fields.outdoor.valueAsNumber,ecodanKwh:fields.ecodanKwh.value === "" ? null : fields.ecodanKwh.valueAsNumber,mode:fields.mode.value,quality:fields.quality.value});
    detailsRevision++;
    snapshot.householdReadings = [...(snapshot.householdReadings ?? []).filter(row => row.date !== reading.date),reading];
    renderElpatron(document.getElementById("elpatron-comparison"),snapshot.elpatronPeriods,snapshot.bills,snapshot.householdReadings,snapshot.householdTotals);
    status.textContent = "Daily reading saved.";
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
});
const renderBreakdown = createMonthlyBreakdown(document.getElementById("monthly-energy-breakdown"));
const renderInventory = createDeviceInventory(document.getElementById("device-inventory"), async input => {
  const { estimate } = await saveDashboardEdit({operation:"device-estimate", ...input});
  detailsRevision++;
  snapshot.deviceEstimates = [
    ...(snapshot.deviceEstimates ?? []).filter(entry =>
      entry.device!==estimate.device || entry.month!==estimate.month || entry.scope!==estimate.scope),
    estimate
  ];
  return snapshot.deviceEstimates;
}, async input => {
  const result = await saveDashboardEdit(input);
  detailsRevision++;
  snapshot.deviceInventory = result.inventory;
  return result;
});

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
  renderElpatron(document.getElementById("elpatron-comparison"),snapshot.elpatronPeriods,snapshot.bills,snapshot.householdReadings,snapshot.householdTotals);
  updatePeriodOptions();
  if(notes.value===lastServerNotes)notes.value=snapshot.insightNotes??"";
  lastServerNotes=snapshot.insightNotes??"";
  updateHeating();
}
kind.value = snapshot.heating.find(reading => reading.kind === "electricity")?.kind ?? snapshot.heating[0]?.kind ?? "electricity";
kind.addEventListener("change", updateHeating);
renderDetails();

let loading = false;
async function refreshDetails() {
  if (loading) return;
  loading = true;
  const revision = detailsRevision;
  try {
    const response = await fetch("/home-energy/analysis/?details=1", { cache: "no-store" });
    if (!response.ok) return;
    const updated = await response.json();
    if (revision === detailsRevision && JSON.stringify(updated) !== JSON.stringify(snapshot)) {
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

