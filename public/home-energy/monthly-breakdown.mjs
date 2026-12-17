const quantity = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const sliceLabels = {
  heating: "Space heating",
  hotWater: "Hot water",
  pool: "Pool",
  devices: "Other measured devices",
  remainder: "Unallocated"
};
const kwh = value => `${quantity.format(value)} kWh`;
const validKwh = value => Number.isFinite(value) && value >= 0;

export function monthlyBreakdownMarkup(formMarkup = "") {
  return `
    <details id="monthly-energy-breakdown" class="energy-breakdown analysis-disclosure">
      <summary><h2>Monthly energy breakdown</h2></summary>
      <div class="energy-breakdown-month">
        <label for="breakdown-month">Month</label>
        <select id="breakdown-month" disabled></select>
      </div>
      <p class="energy-breakdown-total"></p>
      <div class="energy-breakdown-bar" aria-hidden="true" hidden></div>
      <dl class="energy-breakdown-values"></dl>
      <p class="energy-breakdown-note"></p>
      ${formMarkup}
    </details>`;
}

export const pcSetupParts = new Set(["main-pc", "main-pc-screen-1", "main-pc-screen-2"]);

export function combinedPcReadingMonths(readings) {
  return new Set(readings.filter(reading => reading.device === "pc-screens" && validKwh(reading.kwh)).map(reading => reading.month));
}

export function summarizeMonthlyBreakdown({ bills = [], heating = [], allocations = [], deviceReadings = [] }) {
  const byMonth = new Map();
  function monthData(month) {
    if (!byMonth.has(month)) byMonth.set(month, { month });
    return byMonth.get(month);
  }
  for (const bill of bills) {
    if (monthPattern.test(bill.month) && validKwh(bill.kwh)) monthData(bill.month).total = bill.kwh;
  }
  for (const reading of heating) {
    if (reading.kind !== "electricity" || !monthPattern.test(reading.month)) continue;
    const month = monthData(reading.month);
    month.heating = reading.heating;
    month.hotWater = reading.hotWater;
    month.provisional = reading.complete === false;
  }
  for (const reading of allocations) {
    if (!monthPattern.test(reading.month)) continue;
    const month = monthData(reading.month);
    month.pool = reading.pool;
    month.devices = reading.devices;
  }
  const combinedMonths = combinedPcReadingMonths(deviceReadings);
  for (const reading of deviceReadings) {
    if (combinedMonths.has(reading.month) && pcSetupParts.has(reading.device)) continue;
    if (!monthPattern.test(reading.month) || !validKwh(reading.kwh)) continue;
    const month = monthData(reading.month);
    if (reading.device === "pool") month.measuredPool = reading.kwh;
    else month.measuredDevices = (month.measuredDevices ?? 0) + reading.kwh;
  }
  return [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month)).map(month => {
    month.pool ??= month.measuredPool;
    month.devices ??= month.measuredDevices;
    const slices = Object.entries(sliceLabels).slice(0, -1).map(([key, label]) => ({
      key, label, value: validKwh(month[key]) ? month[key] : null
    }));
    const allocated = slices.reduce((sum, slice) => sum + (slice.value ?? 0), 0);
    const difference = month.total === undefined ? null : month.total - allocated;
    const overage = difference !== null && difference < -0.000001 ? -difference : 0;
    slices.push({ key: "remainder", label: sliceLabels.remainder,
      value: difference === null || overage ? null : Math.max(0, difference) });
    return { ...month, slices, overage };
  });
}

function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

export function createMonthlyBreakdown(section) {
  const selector = section.querySelector("#breakdown-month");
  const total = section.querySelector(".energy-breakdown-total");
  const bar = section.querySelector(".energy-breakdown-bar");
  const values = section.querySelector(".energy-breakdown-values");
  const note = section.querySelector(".energy-breakdown-note");
  let months = [];

  function draw() {
    const month = months.find(reading => reading.month === selector.value);
    const slices = month?.slices ?? [];
    total.textContent = month?.total === undefined ? "No E.ON bill usage recorded for this month." : `E.ON total · ${kwh(month.total)}`;
    const segments = [];
    if (month?.total > 0 && !month.overage) {
      for (const slice of slices.filter(({ value }) => value > 0)) {
        const segment = node("span", `energy-breakdown-${slice.key}`);
        segment.style.flexGrow = String(slice.value);
        segments.push(segment);
      }
    }
    bar.hidden = !segments.length;
    bar.replaceChildren(...segments);
    values.replaceChildren(...slices.flatMap(({ key, label, value }) => [
      node("dt", `energy-breakdown-key energy-breakdown-${key}`, label),
      node("dd", "", value === null ? (key === "remainder" ? "Unavailable" : "No reading") : kwh(value))
    ]));
    note.textContent = month?.overage
      ? `Recorded readings exceed the E.ON total by ${kwh(month.overage)}. Check the month and any overlapping readings.`
      : month?.total === undefined ? ""
      : month.provisional
        ? "The Ecodan reading is provisional. Unallocated can include heating since that reading."
        : "Unallocated is the E.ON total minus the readings entered above.";
  }

  selector.addEventListener("change", draw);
  return function update(snapshot, preferredMonth = selector.value) {
    months = summarizeMonthlyBreakdown(snapshot);
    selector.disabled = months.length === 0;
    selector.replaceChildren(...months.map(({ month }) => {
      const option = node("option", "", monthLabel.format(new Date(`${month}-01T00:00:00Z`)));
      option.value = month;
      return option;
    }));
    const selected = months.some(({ month }) => month === preferredMonth) ? preferredMonth
      : (months.find(({ total }) => total !== undefined) ?? months[0])?.month ?? "";
    selector.value = selected;
    draw();
    return selected;
  };
}
