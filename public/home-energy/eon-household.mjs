const number = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
const dailyKwh = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const dateLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const formatDate = date => dateLabel.format(new Date(`${date}T00:00:00Z`));

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function householdReading(input) {
  const { date, kwh, mode, quality, outdoor = null } = input ?? {};
  if (!validDate(date) || !Number.isFinite(kwh) || kwh < 0 || !["on", "off", "transition", "unknown"].includes(mode) ||
      !["meter", "chart", "provisional"].includes(quality) || (outdoor !== null && (!Number.isFinite(outdoor) || outdoor < -100 || outdoor > 100))) return null;
  return { date, month: date.slice(0, 7), kwh, mode, quality, outdoor };
}

export function householdTotal(input) {
  const { start, end, kwh } = input ?? {};
  if (!validDate(start) || !validDate(end) || end < start || !Number.isFinite(kwh) || kwh < 0) return null;
  return { start, end, month: start.slice(0, 7), kwh };
}

export function compareHousehold(readings) {
  const eligible = readings.filter(row => row.quality !== "provisional");
  const average = mode => {
    const rows = eligible.filter(row => row.mode === mode);
    const temperatures = rows.filter(row => Number.isFinite(row.outdoor));
    return { days: rows.length, average: rows.length ? rows.reduce((sum, row) => sum + row.kwh, 0) / rows.length : null,
      outdoor: temperatures.length === rows.length && rows.length ? temperatures.reduce((sum,row) => sum + row.outdoor,0) / temperatures.length : null,
      estimated: rows.some(row => row.quality === "chart") };
  };
  const on = average("on"), off = average("off");
  return { on, off, saving: on.average > 0 && off.average !== null ? on.average - off.average : null,
    percent: on.average > 0 && off.average !== null ? (on.average - off.average) / on.average * 100 : null };
}

export function householdMarkup(editable = false) {
  return `<section id="eon-household" class="energy-breakdown">
    <h3>E.ON whole-house electricity</h3>
    <p class="household-summary" role="status"></p>
    <p class="energy-breakdown-note">Daily grid consumption. The comparison excludes switch-over days, unknown settings and provisional readings. Chart estimates are approximate. Household savings include appliances and are not weather-adjusted.</p>
    <ul class="household-totals"></ul>
    <div class="usage-table-scroll" tabindex="0" role="region" aria-label="E.ON daily electricity readings">
      <table class="elpatron-table"><thead><tr><th>Date</th><th>Elpatron</th><th>Outdoor avg.</th><th>Household kWh</th><th>Reading</th></tr></thead><tbody></tbody></table>
    </div>
    ${editable ? `<details class="energy-breakdown-entry analysis-disclosure"><summary>Add or update E.ON daily reading</summary>
      <form class="energy-breakdown-form" id="eon-household-form">
        <div class="energy-breakdown-form-fields">
          <label>Date<input type="date" name="date" required></label>
          <label>Household electricity (kWh)<input type="number" name="kwh" min="0" step="any" required></label>
          <label>Outdoor average (optional °C)<input type="number" name="outdoor" min="-100" max="100" step="any"></label>
          <label>Elpatron<select name="mode"><option value="off">Off</option><option value="on">On</option><option value="transition">Switch-over day</option><option value="unknown">Unknown</option></select></label>
          <label>Reading<select name="quality"><option value="meter">Complete E.ON reading</option><option value="provisional">Provisional</option><option value="chart">Chart estimate</option></select></label>
          <button type="submit">Save daily reading</button>
        </div><p>Choose an existing date to replace its reading.</p><p class="energy-breakdown-save-status" role="status"></p>
      </form></details>` : ""}
  </section>`;
}

export function renderHousehold(section, readings = [], totals = []) {
  if (!section) return;
  const { on, off, saving, percent } = compareHousehold(readings);
  const average = row => row.average === null ? "No readings" : `${row.estimated ? "≈" : ""}${number.format(row.average)} kWh/day (${row.days} days${row.outdoor === null ? "" : `, ${number.format(row.outdoor)}°C outdoors`})`;
  section.querySelector(".household-summary").textContent = `On: ${average(on)} · Off: ${average(off)}` +
    (saving === null ? "" : ` · ${on.estimated || off.estimated ? "Estimated " : ""}${number.format(Math.abs(percent))}% ${saving >= 0 ? "lower" : "higher"} household usage (${number.format(Math.abs(saving))} kWh/day).`);
  section.querySelector(".household-totals").replaceChildren(...totals.map(total => {
    const item = document.createElement("li");
    item.textContent = `${formatDate(total.start)} – ${formatDate(total.end)}: ${number.format(total.kwh)} kWh (E.ON reported total)`;
    return item;
  }));
  const modes = { on: "On", off: "Off", transition: "Switch-over day", unknown: "Unknown" };
  const qualities = { meter: "Complete E.ON reading", chart: "Approx. from chart", provisional: "Provisional" };
  section.querySelector("tbody").replaceChildren(...[...readings].sort((a,b) => a.date.localeCompare(b.date)).map(row => {
    const tr = document.createElement("tr");
    for (const [index, value] of [formatDate(row.date), modes[row.mode], Number.isFinite(row.outdoor) ? `${number.format(row.outdoor)}°C` : "—", `${row.quality === "chart" ? "≈" : ""}${dailyKwh.format(row.kwh)}`, qualities[row.quality]].entries()) {
      const cell = document.createElement(index === 0 ? "th" : "td");
      if (index === 0) cell.scope = "row";
      cell.textContent = value;
      tr.append(cell);
    }
    return tr;
  }));
}
