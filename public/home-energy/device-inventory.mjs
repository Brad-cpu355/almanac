const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const stockholmMonth = new Intl.DateTimeFormat("sv-SE", { month: "2-digit", year: "numeric", timeZone: "Europe/Stockholm" });
const quantity = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const energyLabel = value => `${quantity.format(value)} kWh`;

export function deviceInventoryMarkup(formMarkup = "") {
  return `
    <details id="device-inventory" class="energy-breakdown analysis-disclosure">
      <summary><h2>Device electricity use</h2></summary>
      <div class="energy-breakdown-month">
        <label for="device-inventory-month">Month</label>
        <select id="device-inventory-month" disabled></select>
      </div>
      <p class="device-inventory-total"></p>
      ${formMarkup}
      <p class="energy-breakdown-note">Estimates use the listed running times and assumed power or energy per cycle. The pool estimate assumes a full month of operation from June through October. Only measured values are used in the monthly energy breakdown.</p>
      <div class="device-inventory-table">
        <table>
          <caption class="device-inventory-caption">Electricity use by device (kWh)</caption>
          <thead><tr><th scope="col">Device</th><th scope="col">Monthly kWh</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </details>`;
}

export function estimateDeviceMonth(inventory, readings, month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const measured = new Map(readings.filter(reading => reading.month === month).map(reading => [reading.device, reading.kwh]));
  return inventory.map(device => {
    const active = !device.months || device.months.includes(monthNumber);
    const estimated = Math.round((active ? device.dailyKwh * days : 0) * 100) / 100;
    const value = measured.get(device.id);
    return { ...device, active, estimated, measured: Number.isFinite(value) && value >= 0 ? value : null };
  });
}

function element(tag, label, className) {
  const node = document.createElement(tag);
  node.textContent = label;
  if (className) node.className = className;
  return node;
}

export function createDeviceInventory(section) {
  const selector = section.querySelector("#device-inventory-month");
  const table = section.querySelector("tbody");
  const total = section.querySelector(".device-inventory-total");
  let inventory = [];
  let readings = [];

  function draw() {
    const rows = selector.value ? estimateDeviceMonth(inventory, readings, selector.value) : [];
    let measuredTotal = 0;
    let estimatedTotal = 0;
    for (const row of rows.filter(({ id }) => id !== "pool")) {
      if (row.measured === null) estimatedTotal += row.estimated;
      else measuredTotal += row.measured;
    }
    total.textContent = `Excluding pool: ${energyLabel(measuredTotal)} measured + ${energyLabel(estimatedTotal)} estimated.`;
    table.replaceChildren(...rows.map(device => {
      const row = document.createElement("tr");
      const heading = element("th", device.name);
      heading.scope = "row";
      heading.append(element("small", device.active ? device.usage : "Pool season assumed June–October"));
      const value = element("td", quantity.format(device.measured ?? device.estimated));
      value.append(element("small", device.measured === null ? "Estimate" : "Measured", device.measured === null ? "" : "device-inventory-measured"));
      row.append(heading, value);
      return row;
    }));
  }

  selector.addEventListener("change", draw);
  return function update(snapshot, preferredMonth = selector.value) {
    inventory = snapshot.deviceInventory ?? [];
    readings = snapshot.deviceReadings ?? [];
    const billMonths = (snapshot.bills ?? []).map(bill => bill.month).filter(month => monthPattern.test(month)).sort();
    const available = [...new Set([...billMonths, ...readings.map(reading => reading.month), stockholmMonth.format(new Date())])]
      .filter(month => monthPattern.test(month)).sort().reverse();
    selector.disabled = inventory.length === 0;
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
