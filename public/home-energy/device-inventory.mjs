import { combinedPcReadingMonths, pcSetupParts } from "./monthly-breakdown.mjs?v=3";

const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const stockholmMonth = new Intl.DateTimeFormat("sv-SE", { month: "2-digit", year: "numeric", timeZone: "Europe/Stockholm" });
const quantity = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const energyLabel = value => `${quantity.format(value)} kWh`;
const currency = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const costLabel = value => `${currency.format(value)} kr`;

export function deviceInventoryMarkup(formMarkup = "", management = false) {
  return `
    <details id="device-inventory" class="energy-breakdown analysis-disclosure">
      <summary><h2>Device electricity use</h2></summary>
      <div class="energy-breakdown-month">
        <label for="device-inventory-month">Month</label>
        <select id="device-inventory-month" disabled></select>
      </div>
      <p class="device-inventory-total"></p>
      <p class="energy-breakdown-note device-inventory-rate"></p>
      ${management ? `<details id="device-management" class="energy-breakdown-entry analysis-disclosure">
        <summary>Manage devices</summary>
        <form class="energy-breakdown-form">
          <div class="energy-breakdown-form-fields">
            <label>Device<select name="device"><option value="">Add a new device…</option></select></label>
            <label>Name<input name="name" maxlength="80" required></label>
            <label class="device-management-description">Description<textarea name="description" rows="2" maxlength="400"></textarea></label>
            <label class="device-management-initial">Estimated kWh for starting month<input name="kwh" type="number" min="0" step="any" required></label>
            <label class="device-management-month">Effective month<input name="month" type="month" required></label>
            <button type="submit">Add device</button>
            <button type="button" class="device-management-archive" hidden>Remove device</button>
          </div>
          <p class="energy-breakdown-note">Removing a device archives it and stops its estimates from the effective month. Recorded measurements remain in the table for their original months. You can restore it later.</p>
          <p class="device-management-status" role="status"></p>
        </form>
        <div class="device-forecast-controls" hidden>
          <label>Smart plug appliance history<select class="device-forecast-source"></select></label>
          <button type="button" class="device-forecast-save">Save forecast source</button>
          <p class="energy-breakdown-note">Link the appliance being measured to this device. Choose Manual estimate to use your own estimate.</p>
          <p class="device-forecast-status" role="status"></p>
        </div>
      </details>` : ""}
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
  return Boolean(device?.startMonth && month < device.startMonth) ||
    device?.archiveHistory?.find(event => event.month <= month)?.archived === true;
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

export function deviceMonthCosts(inventory, readings, bills, month, estimates = [], forecasts = []) {
  const validBill = bill => bill && Number.isFinite(bill.kwh) && bill.kwh > 0 && Number.isFinite(bill.variable) && bill.variable >= 0;
  const bill = bills.find(bill => bill.month === month);
  const rate = validBill(bill) ? bill.variable / 100 / bill.kwh : null;
  const lastBill = bills.filter(bill => bill.month < month && validBill(bill)).sort((a,b)=>b.month.localeCompare(a.month))[0];
  const forecastRate = rate ?? (lastBill ? lastBill.variable / 100 / lastBill.kwh : null);
  const rows = estimateDeviceMonth(inventory, readings, month, estimates).map(device => {
    const forecast = forecasts.find(entry=>entry.device===device.id);
    const projection = forecast?.projection;
    const measured = device.measured ?? (projection?.fullMonth ? projection.measuredKwh : null);
    const estimated = projection?.projectedKwh ?? device.estimated;
    const kwh = measured ?? estimated;
    const usingForecast = device.measured === null && Boolean(projection);
    const costRate = usingForecast ? forecastRate : rate;
    return { ...device, measured, estimated, forecast, usingForecast, kwh,
      forecastRateMonth:usingForecast&&rate===null&&lastBill ? lastBill.month : null,
      cost: costRate === null ? null : kwh * costRate };
  }).sort((a, b) => b.kwh - a.kwh || a.name.localeCompare(b.name));
  return { rate, rows };
}

function element(tag, label, className) {
  const node = document.createElement(tag);
  node.textContent = label;
  if (className) node.className = className;
  return node;
}

export function createDeviceInventory(section, saveEstimate, saveDevice) {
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
  const management = section.querySelector("#device-management");
  const managementForm = management?.querySelector("form");
  const managementFields = managementForm?.elements;
  const archiveButton = management?.querySelector(".device-management-archive");
  const managementStatus = management?.querySelector(".device-management-status");
  let managementReady = false;
  const forecastControls = management?.querySelector(".device-forecast-controls");
  const forecastSource = management?.querySelector(".device-forecast-source");
  const forecastSave = management?.querySelector(".device-forecast-save");
  const forecastStatus = management?.querySelector(".device-forecast-status");
  let forecastData = {month:"",appliances:[],links:[],forecasts:[]};
  let forecastRequest = 0;
  let forecastLoading = false;
  let requestedMonth = "";
  const forecastLoadStatus=element("p","","energy-breakdown-note");
  forecastLoadStatus.setAttribute("role","status");
  rateNote.after(forecastLoadStatus);
  let linking = false;
  let sourceDraft = false;

  function updateForecastControls() {
    if (!forecastControls) return;
    const device = inventory.find(entry=>entry.id===managementFields.device.value);
    forecastControls.hidden = !device || device.measurementOnly;
    if (forecastControls.hidden) return;
    const linked = forecastData.links.find(link=>link.device===device.id)?.appliance ?? "";
    const selected = sourceDraft ? forecastSource.value : linked;
    const options = [new Option("Manual estimate",""), ...forecastData.appliances.map(appliance=>{
      const option=new Option(appliance.label,appliance.id);
      option.disabled=forecastData.links.some(link=>link.device!==device.id&&link.appliance===appliance.id);
      return option;
    })];
    forecastSource.replaceChildren(...options);
    forecastSource.value = options.some(option=>option.value===selected) ? selected : linked;
    forecastSource.disabled = linking || saving || !forecastData.month;
    forecastSave.disabled = forecastSource.disabled || forecastSource.value===linked;
  }

  async function refreshForecast(force = false) {
    if (!forecastControls || !section.open || !selector.value) return;
    const month=selector.value;
    if (!force && forecastLoading && requestedMonth===month) return;
    const request=++forecastRequest;
    forecastLoading=true;
    requestedMonth=month;
    if(forecastData.month!==month)forecastLoadStatus.textContent="Loading smart plug forecasts…";
    try {
      const response=await fetch("/api/device-smart-plug-forecasts?month="+encodeURIComponent(month),{cache:"no-store"});
      if(!response.ok)throw new Error("Smart plug forecasts unavailable.");
      const result=await response.json();
      if(request!==forecastRequest || selector.value!==month)return;
      if(JSON.stringify(result)!==JSON.stringify(forecastData)){
        forecastData=result;
        updateForecastControls();
        draw();
      }
      forecastLoadStatus.textContent="";
    }catch(error){
      if(request===forecastRequest)forecastLoadStatus.textContent="Smart plug forecasts unavailable. Showing the last available estimates.";
    }finally{
      if(request===forecastRequest)forecastLoading=false;
    }
  }

  if(forecastControls){
    forecastSource.addEventListener("change",()=>{sourceDraft=true;updateForecastControls();});
    forecastSave.addEventListener("click",async()=>{
      if(linking||saving)return;
      linking=true;
      const device=managementFields.device.value;
      const appliance=forecastSource.value||null;
      forecastStatus.textContent="Saving…";
      updateForecastControls();
      try {
        const response=await fetch("/api/device-smart-plug-forecasts",{method:"POST",
          headers:{"Content-Type":"application/json"},body:JSON.stringify({device,appliance})});
        const result=await response.json();
        if(!response.ok)throw new Error(result.error||"Unable to save forecast source.");
        sourceDraft=false;
        await refreshForecast(true);
        forecastStatus.textContent=appliance?"Smart plug forecast linked.":"Manual estimate selected.";
      }catch(error){forecastStatus.textContent=error.message;}
      finally{linking=false;updateForecastControls();}
    });
    section.addEventListener("toggle",()=>{if(section.open)void refreshForecast(true);});
    window.addEventListener("focus",()=>{if(section.open)void refreshForecast();});
    window.setInterval(()=>{if(!document.hidden&&section.open)void refreshForecast();},60000);
  }

  function updateManagementControls() {
    if (!managementForm) return;
    const device = inventory.find(entry => entry.id === managementFields.device.value);
    const adding = !device;
    const effectiveMonth = managementFields.month.value;
    const archived = deviceArchivedInMonth(device, effectiveMonth);
    const beforeStart = Boolean(device?.startMonth && effectiveMonth < device.startMonth);
    managementForm.querySelector(".device-management-initial").hidden = !adding;
    managementFields.kwh.required = adding;
    managementFields.kwh.disabled = !adding || saving;
    managementForm.querySelector("button[type=submit]").textContent = adding ? "Add device" : "Save details";
    archiveButton.hidden = adding;
    archiveButton.textContent = archived ? "Restore device" : "Remove device";
    archiveButton.disabled = adding || saving || !effectiveMonth || beforeStart;
    managementFields.month.min = device?.startMonth ?? "1000-01";
    updateForecastControls();
  }

  function populateManagement() {
    if (!managementForm) return;
    const device = inventory.find(entry => entry.id === managementFields.device.value);
    sourceDraft=false;
    managementFields.name.value = device?.name ?? "";
    managementFields.description.value = device?.usage ?? "";
    managementFields.kwh.value = "";
    managementFields.month.value = device?.startMonth && selector.value < device.startMonth
      ? device.startMonth : selector.value;
    updateManagementControls();
  }

  function updateManagementCatalog(preferred = managementFields?.device.value) {
    if (!managementForm) return;
    const choices = [...inventory].sort((a,b) => a.name.localeCompare(b.name));
    managementFields.device.replaceChildren(new Option("Add a new device…",""), ...choices.map(device => {
      const status = device.startMonth && selector.value < device.startMonth
        ? " · Starts "+device.startMonth
        : deviceArchivedInMonth(device, selector.value) ? " · Archived" : "";
      return new Option(device.name+status, device.id);
    }));
    managementFields.device.value = choices.some(device => device.id === preferred) ? preferred : "";
    if (!managementReady || preferred !== managementFields.device.value) populateManagement();
    else updateManagementControls();
    managementReady = true;
  }

  function updateMonths(preferredMonth = selector.value) {
    const billMonths = bills.map(bill => bill.month).filter(month => monthPattern.test(month)).sort();
    const deviceMonths = inventory.flatMap(device => [device.startMonth, ...(device.archiveHistory ?? []).map(event => event.month)]);
    const available = [...new Set([...billMonths, ...readings.map(reading => reading.month), ...estimates.map(estimate => estimate.month),
      ...deviceMonths, stockholmMonth.format(new Date())])].filter(month => typeof month === "string" && monthPattern.test(month)).sort().reverse();
    selector.disabled = saving || inventory.length === 0;
    selector.replaceChildren(...available.map(month => {
      const option = element("option", monthLabel.format(new Date(`${month}-01T00:00:00Z`)));
      option.value = month;
      return option;
    }));
    selector.value = available.includes(preferredMonth) ? preferredMonth : (forecastControls ? stockholmMonth.format(new Date()) : billMonths.at(-1) ?? available[0]);
  }

  async function persistDevice(input) {
    if (saving || !saveDevice) return;
    saving = true;
    selector.disabled = true;
    for (const field of managementFields) field.disabled = true;
    managementStatus.textContent = "Saving…";
    draw();
    try {
      const result = await saveDevice(input);
      inventory = result.inventory;
      updateMonths(input.operation === "device-archive" ? input.month : input.id === "" ? input.startMonth : selector.value);
      if (editor && !inventory.some(device => device.id === editor.device && !deviceArchivedInMonth(device, selector.value))) editor = null;
      updateManagementCatalog(result.device);
      populateManagement();
      void refreshForecast(true);
      managementStatus.textContent = input.operation === "device-archive"
        ? (input.archived ? "Device archived." : "Device restored.") : "Device details saved.";
    } catch (error) {
      managementStatus.textContent = error.message;
    } finally {
      saving = false;
      for (const field of managementFields) field.disabled = false;
      selector.disabled = inventory.length===0;
      updateManagementControls();
      draw();
    }
  }

  if (managementForm) {
    managementFields.device.addEventListener("change", () => { managementStatus.textContent=""; populateManagement(); });
    managementFields.month.addEventListener("change", updateManagementControls);
    managementForm.addEventListener("submit", event => {
      event.preventDefault();
      const id = managementFields.device.value;
      void persistDevice({operation:"device-details",id,name:managementFields.name.value,
        description:managementFields.description.value,
        ...(!id ? {startMonth:managementFields.month.value,kwh:managementFields.kwh.valueAsNumber} : {})});
    });
    archiveButton.addEventListener("click", () => {
      if (!managementFields.month.reportValidity()) return;
      const device = inventory.find(entry => entry.id === managementFields.device.value);
      if (!device) return;
      const month = managementFields.month.value;
      void persistDevice({operation:"device-archive",id:device.id,month,archived:!deviceArchivedInMonth(device,month)});
    });
  }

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
    const forecasts=forecastData.month===selector.value?forecastData.forecasts:[];
    const { rate, rows } = selector.value ? deviceMonthCosts(inventory, readings, bills, selector.value, estimates, forecasts) : { rate: null, rows: [] };
    rateNote.textContent = rate === null
      ? (rows.some(row=>row.forecastRateMonth) ? "Smart plug forecast costs use the latest available E.ON usage rate; other device costs appear when the selected month's bill is available." : "No usable E.ON usage rate for this month. Device costs appear when the bill is available.")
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
      if (device.forecast?.measuring) {
        row.classList.add("device-currently-measured");
        heading.append(element("small", "Measuring now", "device-measuring-status"));
      }
      heading.scope = "row";
      if (device.usage) heading.append(element("small", device.usage));
      if (!device.active) heading.append(element("small", "Pool season assumed June–October"));
      if (device.estimateScope && !device.usingForecast) heading.append(element("small", device.estimateScope === "month"
        ? "Custom estimate for this month" : "Custom recurring estimate from "+device.estimateSince));
      if (managementForm && saveDevice) {
        const editDetails = element("button","Edit details","device-estimate-edit");
        editDetails.type = "button";
        editDetails.setAttribute("aria-label","Edit details for "+device.name);
        editDetails.disabled = saving;
        editDetails.addEventListener("click", () => {
          management.open = true;
          managementFields.device.value = device.id;
          managementStatus.textContent = "";
          populateManagement();
          managementFields.name.focus();
          management.scrollIntoView({block:"nearest"});
        });
        heading.append(editDetails);
      }
      const value = element("td", quantity.format(device.kwh));
      const projection=device.forecast?.projection;
      const readingLabel = device.usingForecast
        ? (projection.fullMonth ? "Smart plug · Full month measured" : projection.completeDays>=7 ? "Smart plug forecast" : "Smart plug forecast · Early estimate")
        : device.measured === null
          ? (device.estimateScope === "month" ? "Estimate · This month" : device.estimateScope === "ongoing" ? "Estimate · Updated" : "Estimate")
          : (device.archived ? "Measured · Archived" : "Measured");
      value.append(element("small", readingLabel, device.measured === null ? "" : "device-inventory-measured"));
      if (device.usingForecast) {
        const coverage=Math.min(100,projection.measuredIntervals/projection.totalIntervals*100);
        value.append(element("small",energyLabel(projection.measuredKwh)+" measured · "+quantity.format(coverage)+"% of month"));
        value.append(element("small",projection.completeDays>0 ? projection.completeDays+" complete sample days" : quantity.format(projection.sampleIntervals/4)+" sample hours"));
        value.append(element("small","Latest measurement "+projection.lastDay));
        heading.append(element("small","Linked to "+device.forecast.label));
      } else if (device.forecast && !projection && device.measured===null) {
        value.append(element("small","Linked to "+device.forecast.label+" · Awaiting measurements"));
      }
      const cost = element("td", device.cost === null ? "—" : costLabel(device.cost), "device-inventory-cost");
      if(device.forecastRateMonth)cost.append(element("small","Rate "+device.forecastRateMonth));
      if (saveEstimate && device.measured === null && !device.measurementOnly && !device.usingForecast) {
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

  selector.addEventListener("change", () => {
    editor = null; notice.textContent = "";
    if (managementForm) {
      const device = inventory.find(entry => entry.id === managementFields.device.value);
      managementFields.month.value = device?.startMonth && selector.value < device.startMonth ? device.startMonth : selector.value;
      updateManagementCatalog();
    }
    draw();
    void refreshForecast(true);
  });
  return function update(snapshot, preferredMonth = selector.value) {
    inventory = snapshot.deviceInventory ?? [];
    readings = snapshot.deviceReadings ?? [];
    estimates = snapshot.deviceEstimates ?? [];
    bills = snapshot.bills ?? [];
    updateMonths(preferredMonth);
    updateManagementCatalog();
    draw();
    if(forecastData.month!==selector.value)void refreshForecast();
    return selector.value;
  };
}
