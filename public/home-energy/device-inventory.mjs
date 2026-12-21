import { combinedPcReadingMonths, pcSetupParts } from "./monthly-breakdown.mjs?v=3";

const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const stockholmMonth = new Intl.DateTimeFormat("sv-SE", { month: "2-digit", year: "numeric", timeZone: "Europe/Stockholm" });
const quantity = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const energyLabel = value => `${quantity.format(value)} kWh`;
const currency = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const costLabel = value => `${currency.format(value)} kr`;

export function deviceInventoryMarkup(formMarkup = "") {
  return `
    <details id="device-inventory" class="energy-breakdown analysis-disclosure">
      <summary><h2>Device electricity use</h2></summary>
      <div class="energy-breakdown-month">
        <label for="device-inventory-month">Month</label>
        <select id="device-inventory-month" disabled></select>
      </div>
      <p class="device-inventory-total"></p>
      <p class="energy-breakdown-note device-inventory-rate"></p>
      ${formMarkup}
      <p class="energy-breakdown-note">Estimates use the listed running times and assumed power or energy per cycle. The pool estimate assumes a full month of operation from June through October. Only measured values are used in the monthly energy breakdown.</p>
      <div class="device-inventory-table">
        <table>
          <caption class="device-inventory-caption">Highest electricity use first</caption>
          <thead><tr><th scope="col">Device</th><th scope="col" aria-sort="descending">kWh</th><th scope="col">Est. cost</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </details>`;
}

export function deviceArchivedInMonth(device, month) {
  return device?.archiveHistory?.find(event => event.month <= month)?.archived === true;
}

function daysInMonth(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

export function estimateDeviceMonth(inventory, readings, month, estimates = []) {
  const monthNumber = Number(month.slice(5));
  const days = daysInMonth(month);
  const measured = new Map(readings.filter(reading => reading.month === month).map(reading => [reading.device, reading.kwh]));
  const useCombinedReading = combinedPcReadingMonths(readings).has(month);
  return inventory.filter(device => !useCombinedReading || !pcSetupParts.has(device.id)).map(device => {
    const active = !device.months || device.months.includes(monthNumber);
    const edits = estimates.filter(estimate => estimate.device === device.id && estimate.month <= month);
    const monthly = edits.find(estimate => estimate.scope === "month" && estimate.month === month);
    const ongoing = edits.filter(estimate => estimate.scope === "ongoing")
      .sort((a,b) => b.month.localeCompare(a.month))[0];
    const dailyKwh = ongoing?.kwh != null ? ongoing.kwh / daysInMonth(ongoing.month) : device.dailyKwh;
    const estimated = Math.round((monthly?.kwh ?? (active ? dailyKwh * days : 0)) * 100) / 100;
    const estimateScope = monthly?.kwh != null ? "month" : ongoing?.kwh != null && active ? "ongoing" : null;
    const value = measured.get(device.id);
    return { ...device, active, estimated, estimateScope, estimateSince: ongoing?.month, archived: deviceArchivedInMonth(device, month),
      measured: Number.isFinite(value) && value >= 0 ? value : null };
  }).filter(device => (!device.archived && !device.measurementOnly) || device.measured !== null);
}

export function deviceMonthCosts(inventory, readings, bills, month, estimates = []) {
  const bill = bills.find(bill => bill.month === month);
  const rate = bill && Number.isFinite(bill.kwh) && bill.kwh > 0 && Number.isFinite(bill.variable) && bill.variable >= 0
    ? bill.variable / 100 / bill.kwh : null;
  const rows = estimateDeviceMonth(inventory, readings, month, estimates).map(device => {
    const kwh = device.measured ?? device.estimated;
    return { ...device, kwh, cost: rate === null ? null : kwh * rate };
  }).sort((a, b) => b.kwh - a.kwh || a.name.localeCompare(b.name));
  return { rate, rows };
}

function element(tag, label, className) {
  const node = document.createElement(tag);
  node.textContent = label;
  if (className) node.className = className;
  return node;
}

export function createDeviceInventory(section, saveEstimate) {
  const selector = section.querySelector("#device-inventory-month");
  const table = section.querySelector("tbody");
  const total = section.querySelector(".device-inventory-total");
  const rateNote = section.querySelector(".device-inventory-rate");
  let bills = [];
  let inventory = [];
  let readings = [];
  let estimates = [];
  let editor = null;
  let saving = false;
  const notice = element("p", "", "device-inventory-save-status");
  notice.setAttribute("role", "status");
  section.querySelector(".device-inventory-table").before(notice);

  function openEditor(device) {
    if (saving) return;
    if (editor?.device === device.id) {
      editor = null;
      draw();
      return;
    }
    const month = selector.value;
    const row = document.createElement("tr");
    const cell = row.insertCell();
    cell.colSpan = 3;
    cell.className = "device-estimate-editor";
    const form = document.createElement("form");
    form.className = "energy-breakdown-form";
    form.innerHTML = `<strong></strong>
      <div class="energy-breakdown-form-fields">
        <label>Estimated kWh <input type="number" name="kwh" min="0" step="any" required></label>
        <label>Apply to <select name="scope">
          <option value="ongoing">This and future months</option>
          <option value="month">This month only</option>
        </select></label>
        <button type="submit">Save estimate</button>
        <button type="button" class="device-estimate-reset">Reset estimate</button>
        <button type="button" class="device-estimate-cancel">Cancel</button>
      </div>
      <p class="energy-breakdown-note">Future monthly values adjust for the number of days in each month. Individual month estimates take priority over recurring estimates.</p>
      <p class="device-estimate-status" role="status"></p>`;
    form.querySelector("strong").textContent = device.name + " · " + monthLabel.format(new Date(month+"-01T00:00:00Z"));
    cell.append(form);
    const fields = form.elements;
    fields.kwh.value = device.estimated;
    fields.scope.value = device.estimateScope === "month" || !device.active ? "month" : "ongoing";
    const ongoingOption = fields.scope.querySelector('option[value="ongoing"]');
    ongoingOption.disabled = !device.active;
    editor = { device: device.id, row };
    notice.textContent = "";
    async function persist(kwh) {
      if (saving) return;
      saving = true;
      selector.disabled = true;
      for (const field of fields) field.disabled = true;
      const status = form.querySelector(".device-estimate-status");
      status.textContent = "Saving…";
      try {
        estimates = await saveEstimate({device:device.id, month, scope:fields.scope.value, kwh});
        editor = null;
        notice.textContent = device.name + (kwh === null ? " estimate reset." : " estimate saved.");
      } catch (error) {
        status.textContent = error.message;
      } finally {
        saving = false;
        selector.disabled = inventory.length===0;
        for (const field of fields) field.disabled = false;
        draw();
      }
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      void persist(fields.kwh.valueAsNumber);
    });
    form.querySelector(".device-estimate-reset").addEventListener("click", () => void persist(null));
    form.querySelector(".device-estimate-cancel").addEventListener("click", () => { editor=null; draw(); });
    draw();
    fields.kwh.focus();
  }

  function draw() {
    const { rate, rows } = selector.value ? deviceMonthCosts(inventory, readings, bills, selector.value, estimates) : { rate: null, rows: [] };
    rateNote.textContent = rate === null
      ? "No usable E.ON usage rate for this month. Device costs appear when the bill is available."
      : `E.ON average usage rate: ${costLabel(rate)}/kWh including VAT. Device costs exclude fixed charges.`;
    let measuredTotal = 0;
    let estimatedTotal = 0;
    for (const row of rows.filter(({ id }) => id !== "pool")) {
      if (row.measured === null) estimatedTotal += row.estimated;
      else measuredTotal += row.measured;
    }
    total.textContent = `Excluding pool: ${energyLabel(measuredTotal)} measured + ${energyLabel(estimatedTotal)} estimated.`;
    table.replaceChildren(...rows.flatMap(device => {
      const row = document.createElement("tr");
      const heading = element("th", device.name);
      heading.scope = "row";
      const usage = device.estimateScope === "month" ? "Custom estimate for this month"
        : device.estimateScope === "ongoing" ? "Custom recurring estimate from "+device.estimateSince
        : device.active ? device.usage : "Pool season assumed June–October";
      heading.append(element("small", usage));
      const value = element("td", quantity.format(device.kwh));
      const readingLabel = device.measured === null
        ? (device.estimateScope === "month" ? "Estimate · This month" : device.estimateScope === "ongoing" ? "Estimate · Updated" : "Estimate")
        : (device.archived ? "Measured · Archived" : "Measured");
      value.append(element("small", readingLabel, device.measured === null ? "" : "device-inventory-measured"));
      const cost = element("td", device.cost === null ? "—" : costLabel(device.cost), "device-inventory-cost");
      if (saveEstimate && device.measured === null && !device.measurementOnly) {
        const edit = element("button", "Edit estimate", "device-estimate-edit");
        edit.type = "button";
        edit.setAttribute("aria-label", "Edit estimate for "+device.name);
        edit.disabled = saving;
        edit.addEventListener("click", () => openEditor(device));
        value.append(edit);
      }
      row.append(heading, value, cost);
      return editor?.device===device.id ? [row,editor.row] : [row];
    }));
  }

  selector.addEventListener("change", () => { editor = null; notice.textContent = ""; draw(); });
  return function update(snapshot, preferredMonth = selector.value) {
    inventory = snapshot.deviceInventory ?? [];
    readings = snapshot.deviceReadings ?? [];
    estimates = snapshot.deviceEstimates ?? [];
    bills = snapshot.bills ?? [];
    const billMonths = bills.map(bill => bill.month).filter(month => monthPattern.test(month)).sort();
    const available = [...new Set([...billMonths, ...readings.map(reading => reading.month), stockholmMonth.format(new Date())])]
      .filter(month => monthPattern.test(month)).sort().reverse();
    selector.disabled = saving || inventory.length === 0;
    selector.replaceChildren(...available.map(month => {
      const option = element("option", monthLabel.format(new Date(`${month}-01T00:00:00Z`)));
      option.value = month;
      return option;
    }));
    selector.value = available.includes(preferredMonth) ? preferredMonth : (billMonths.at(-1) ?? available[0]);
    draw();
    return selector.value;
  };
}
