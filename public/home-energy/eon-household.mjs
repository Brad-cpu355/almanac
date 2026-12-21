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
  const { date, kwh, mode, quality, outdoor = null, ecodanKwh = null } = input ?? {};
  if (!validDate(date) || !Number.isFinite(kwh) || kwh < 0 || !["on", "off", "transition", "unknown"].includes(mode) ||
      !["meter", "chart", "provisional"].includes(quality) || (outdoor !== null && (!Number.isFinite(outdoor) || outdoor < -100 || outdoor > 100)) ||
      (ecodanKwh !== null && (!Number.isFinite(ecodanKwh) || ecodanKwh < 0))) return null;
  return { date, month: date.slice(0, 7), kwh, mode, quality, outdoor, ecodanKwh };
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

export function weatherAdjustedHousehold(readings) {
  const baseline = readings.filter(row => row.mode === "on" && row.quality === "meter" && Number.isFinite(row.outdoor));
  if (baseline.length < 5) return null;
  const average = (rows, field) => rows.reduce((sum,row) => sum + row[field],0) / rows.length;
  const meanTemperature = average(baseline,"outdoor"), meanUsage = average(baseline,"kwh");
  const variance = baseline.reduce((sum,row) => sum + (row.outdoor-meanTemperature)**2,0);
  const covariance = baseline.reduce((sum,row) => sum + (row.outdoor-meanTemperature)*(row.kwh-meanUsage),0);
  const low = Math.min(...baseline.map(row=>row.outdoor)), high = Math.max(...baseline.map(row=>row.outdoor));
  if (high-low < 1 || variance === 0 || covariance >= 0) return null;
  const slope = covariance / variance, intercept = meanUsage-slope*meanTemperature;
  const predictions = new Map();
  for (const row of readings) {
    if (row.quality !== "meter" || !["on","off"].includes(row.mode) || !Number.isFinite(row.outdoor) || row.outdoor < low || row.outdoor > high) continue;
    const expected = intercept+slope*row.outdoor;
    if (expected > 0) predictions.set(row.date,expected);
  }
  const compared = readings.filter(row => row.mode === "off" && predictions.has(row.date));
  const expectedTotal = compared.reduce((sum,row) => sum+predictions.get(row.date),0);
  const actualTotal = compared.reduce((sum,row) => sum+row.kwh,0);
  const saving = expectedTotal-actualTotal;
  return { baselineDays:baseline.length, comparedDays:compared.length, low, high, slope, predictions,
    expectedPerDay:compared.length ? expectedTotal/compared.length : null,
    actualPerDay:compared.length ? actualTotal/compared.length : null,
    savingPerDay:compared.length ? saving/compared.length : null,
    savingTotal:compared.length ? saving : null,
    percent:expectedTotal > 0 ? 100*saving/expectedTotal : null };
}

export function householdMarkup(editable = false) {
  return `<section id="eon-household" class="energy-breakdown">
    <h3>E.ON whole-house electricity</h3>
    <p class="household-summary" role="status"></p>
    <figure class="household-chart" hidden>
      <figcaption>Daily household electricity and outdoor temperature</figcaption>
      <p class="household-weather-summary" role="status"></p>
      <div class="household-chart-legend"><span><i class="household-key-usage"></i> Household electricity (kWh)</span><span><i class="household-key-temperature"></i> Outdoor temperature (°C)</span><span class="household-expected-key" hidden><i class="household-key-expected"></i> Expected usage with elpatron on</span><span><i class="household-key-switch"></i> Elpatron switch-over</span></div>
      <div class="household-chart-scroll" tabindex="0" role="region" aria-label="Daily household electricity and temperature graph"></div>
      <p class="energy-breakdown-note household-chart-note"></p>
    </figure>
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
          <label>Ecodan daily electricity (optional kWh)<input type="number" name="ecodanKwh" min="0" step="any"></label>
          <label>Elpatron<select name="mode"><option value="off">Off</option><option value="on">On</option><option value="transition">Switch-over day</option><option value="unknown">Unknown</option></select></label>
          <label>Reading<select name="quality"><option value="meter">Complete E.ON reading</option><option value="provisional">Provisional</option><option value="chart">Chart estimate</option></select></label>
          <button type="submit">Save daily reading</button>
        </div><p>Choose an existing date to replace its reading.</p><p class="energy-breakdown-save-status" role="status"></p>
      </form></details>` : ""}
  </section>`;
}

const dayMs = 86400000;
const dayNumber = date => Date.parse(`${date}T00:00:00Z`) / dayMs;
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const svgNs = "http://www.w3.org/2000/svg";
function svgNode(tag, attrs, value) {
  const node = document.createElementNS(svgNs, tag);
  for (const [name, attr] of Object.entries(attrs)) node.setAttribute(name, String(attr));
  if (value !== undefined) node.textContent = value;
  return node;
}

export function dailyChartData(readings) {
  const rows = [...readings].sort((a,b) => a.date.localeCompare(b.date));
  return rows.map(row => ({...row, day: dayNumber(row.date), share: row.quality === "meter" && row.kwh > 0 && Number.isFinite(row.ecodanKwh) && row.ecodanKwh >= 0 ? 100 * row.ecodanKwh / row.kwh : null}));
}

function renderHouseholdChart(figure, readings) {
  const rows = dailyChartData(readings);
  figure.hidden = !rows.length;
  if (!rows.length) return;
  const model = weatherAdjustedHousehold(rows);
  figure.querySelector(".household-expected-key").hidden = !model;
  figure.querySelector(".household-weather-summary").textContent = model && model.percent !== null
    ? `Weather-adjusted household usage: ${number.format(model.actualPerDay)} kWh/day actual vs ${number.format(model.expectedPerDay)} kWh/day expected with elpatron on. ${number.format(Math.abs(model.percent))}% ${model.percent >= 0 ? "lower" : "higher"} (${number.format(Math.abs(model.savingPerDay))} kWh/day, ${number.format(Math.abs(model.savingTotal))} kWh ${model.savingTotal >= 0 ? "saved" : "extra"} over ${model.comparedDays} comparable days).`
    : "Weather-adjusted savings need at least five complete on-days with varying temperatures and a comparable complete off-day.";
  const first = rows[0].day, last = rows.at(-1).day, days = last - first + 1;
  const width = Math.max(760, days * 26 + 108), left = 57, right = width - 63;
  const top = 33, bottom = 225;
  const stride = (right - left) / days;
  const x = day => left + (day - first + .5) * stride;
  const temperatures = rows.filter(row => Number.isFinite(row.outdoor)).map(row => row.outdoor);
  const expectedValues = model ? [...model.predictions.values()] : [];
  const high = Math.max(20, Math.ceil(Math.max(...rows.map(row => row.kwh),...expectedValues) / 20) * 20);
  const tempLow = Math.min(0, Math.floor(Math.min(0, ...temperatures) / 5) * 5);
  const tempHigh = Math.max(tempLow + 5, Math.ceil(Math.max(0, ...temperatures) / 5) * 5);
  const yKwh = value => bottom - value / high * (bottom - top);
  const yTemp = value => bottom - (value - tempLow) / (tempHigh - tempLow) * (bottom - top);
  const shares = rows.filter(row => row.share !== null);
  const shareBottom = shares.length ? 348 : bottom;
  const svg = svgNode("svg", {viewBox:`0 0 ${width} ${shareBottom + 44}`,role:"img","aria-label":"Daily E.ON household electricity, outdoor temperature, weather-adjusted expected usage, and elpatron switch-over days"});
  svg.style.minWidth = `${width}px`;
  const text = (value, xPos, yPos, attrs = {}) => svgNode("text", {x:xPos,y:yPos,...attrs},value);
  const line = (x1,y1,x2,y2,attrs={}) => svgNode("line", {x1,y1,x2,y2,...attrs});
  svg.append(text("kWh",left - 12,17,{"text-anchor":"end"}),text("°C",right+12,17));
  for (let i=0;i<=4;i++) {
    const y = top + (bottom-top)*i/4;
    svg.append(line(left,y,right,y,{class:"household-grid"}),text(number.format(high*(1-i/4)),left-9,y+4,{"text-anchor":"end"}),
      text(number.format(tempHigh-(tempHigh-tempLow)*i/4),right+9,y+4));
  }
  const transitions = rows.filter(row => row.mode === "transition");
  for (const row of transitions) {
    const position = x(row.day);
    svg.append(svgNode("rect",{x:position-stride/2,y:top,width:stride,height:shareBottom-top,class:"household-switch-band"}),
      line(position,top-5,position,shareBottom,{class:"household-switch-line"}),
      text(`${shortDate.format(new Date(row.day*dayMs))} · switch-over`,position,top-9,{class:"household-switch-label","text-anchor":position > right-100 ? "end" : "start"}));
  }
  for (const row of rows) {
    const height = bottom-yKwh(row.kwh);
    const bar = svgNode("rect", {x:x(row.day)-stride*.32,y:yKwh(row.kwh),width:stride*.64,height:Math.max(height,0),rx:2,
      class:`household-bar${row.quality === "provisional" ? " household-bar-provisional" : row.quality === "chart" ? " household-bar-estimated" : ""}`});
    bar.append(svgNode("title",{},`${formatDate(row.date)}: ${dailyKwh.format(row.kwh)} kWh${row.quality === "provisional" ? " (provisional)" : row.quality === "chart" ? " (estimate)" : ""}`));
    svg.append(bar);
  }
  function drawSeries(value, y, className, unit) {
    let previous = null;
    for (const row of rows) {
      const current = value(row);
      if (!Number.isFinite(current)) { previous=null; continue; }
      const position = x(row.day), height = y(current);
      if (previous && row.day === previous.day+1) svg.append(line(previous.x,previous.y,position,height,{class:className}));
      const point = svgNode("circle",{cx:position,cy:height,r:3,class:`${className}-point`});
      point.append(svgNode("title",{},`${formatDate(row.date)}: ${number.format(current)}${unit}`));
      svg.append(point);
      previous={day:row.day,x:position,y:height};
    }
  }
  drawSeries(row=>row.outdoor,yTemp,"household-temperature","°C");
  if (model) drawSeries(row=>model.predictions.get(row.date),yKwh,"household-expected"," kWh expected");
  if (shares.length) {
    const shareTop = 265, shareHigh = Math.max(100, Math.ceil(Math.max(...shares.map(row=>row.share))/25)*25);
    const yShare = value => shareBottom-value/shareHigh*(shareBottom-shareTop);
    svg.append(text("Ecodan share (%)",left,shareTop-12,{class:"household-share-label"}));
    for(const value of [0,shareHigh/2,shareHigh]) svg.append(line(left,yShare(value),right,yShare(value),{class:"household-grid"}),text(number.format(value),left-9,yShare(value)+4,{"text-anchor":"end"}));
    drawSeries(row=>row.share,yShare,"household-share","%");
  }
  const spacing = Math.max(1,Math.ceil(72/stride));
  for(let day=first;day<=last;day+=spacing) svg.append(text(shortDate.format(new Date(day*dayMs)),x(day),shareBottom+22,{"text-anchor":"middle"}));
  if ((last-first)%spacing !== 0 && (last-first)%spacing*stride >= 40) svg.append(text(shortDate.format(new Date(last*dayMs)),x(last),shareBottom+22,{"text-anchor":"middle"}));
  figure.querySelector(".household-chart-scroll").replaceChildren(svg);
  figure.querySelector(".household-chart-note").textContent = (rows.some(row=>row.quality !== "meter") ? "Faded bars are provisional or estimated. " : "") +
    (model ? `Expected usage is fitted to ${model.baselineDays} complete on-days using daily outdoor temperature (${number.format(model.low)} to ${number.format(model.high)}°C). Only complete days within that range qualify; the estimate does not control for indoor settings or other household activity. ` : "") +
    (shares.length ? "Ecodan share uses complete daily readings for the same day. " : "Enter daily Ecodan electricity when available to add its share of household usage. ") +
    "Missing dates and temperatures leave gaps.";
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
  renderHouseholdChart(section.querySelector(".household-chart"), readings);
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
