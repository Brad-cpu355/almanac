const villaBenchmark = 20_000;
const quantity = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1 });
const shortMonth = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });

export function seasonalBaseline(readings) {
  const years = [...new Set(Object.keys(readings).map(month => Number(month.slice(0,4))))].filter(year => year > 2023).sort();
  const completeYears = years.filter(year => Array.from({length:7},(_,i) =>
    readings[year+"-"+String(i+4).padStart(2,"0")]).every(value => Number.isFinite(value) && value >= 0));
  const values = completeYears.flatMap(year => Array.from({length:7},(_,i) => readings[year+"-"+String(i+4).padStart(2,"0")]));
  return values.length ? { kwh:values.reduce((sum,value)=>sum+value,0)/values.length, years:completeYears } : null;
}

export const insightsMarkup = (villaEstimateMarkup, editable = false) => `
<details class="energy-insights analysis-disclosure">
  <summary><h2>Energy insights</h2></summary>
  <div class="energy-insight-cards">
    <article>
      <h3>Swedish villa benchmark</h3>
      <p class="insight-benchmark-result">Waiting for electricity readings…</p>
      <p>The broad benchmark is 20,000 kWh of electricity per year. House size, insulation and heating type affect the comparison.</p>
      <a href="https://www.energimarknadsbyran.se/el/dina-elavtal-och-kostnader/elhandelsavtalet/elforbrukning/normal-elforbrukning-och-elkostnad-for-villa/">Konsumenternas Energimarknadsbyrå</a>
      ${villaEstimateMarkup}
    </article>
    <article>
      <h3>Boiler replaced in <time datetime="2023-11">November 2023</time></h3>
      <p>The previous system used an electric boiler and an immersion heater for hot water.</p>
      <p class="insight-boiler-result" hidden></p>
    </article>
    <article>
      <h3>Bills versus usage</h3>
      <p class="insight-bill-period">Waiting for electricity bills…</p>
      <dl class="insight-bill-results" hidden></dl>
      <p class="insight-bill-charges" hidden></p>
    </article>
    <article>
      <h3>Seasonal baseline</h3>
      <p class="insight-baseline-result">Waiting for electricity readings…</p>
      <p>Average April–October electricity usage for complete seasons after the 2023 heating-system change. Includes all household loads, including pool and hot water.</p>
    </article>
    ${editable ? `<article class="insight-notes">
      <h3>My energy observations</h3>
      <form id="energy-insights-form">
        <label for="energy-insights-notes">Notes, observations and changes to equipment</label>
        <textarea id="energy-insights-notes" maxlength="16000" rows="6"></textarea>
        <button type="submit">Save observations</button>
        <p role="status" id="energy-insights-status"></p>
      </form>
    </article>` : ""}
  </div>
</details>`;

function shortLabel(month) {
  return shortMonth.format(new Date(`${month}-01T00:00:00Z`));
}

function rollingMonths(latest) {
  const end = new Date(`${latest}-01T00:00:00Z`);
  return Array.from({ length: 12 }, (_, i) =>
    new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11 + i, 1)).toISOString().slice(0, 7));
}

export function usageInsights(readings) {
  const available = Object.keys(readings).filter(month => Number.isFinite(readings[month])).sort();
  const latest = available.at(-1);
  const lastYear = latest ? rollingMonths(latest) : [];
  const sumMonths = months => months.reduce((total, month) => total + readings[month], 0);
  const before = sumMonths(['2023-01', '2023-02', '2023-03']);
  const after = sumMonths(['2024-01', '2024-02', '2024-03']);
  return {
    annual: lastYear.length && lastYear.every(month => Number.isFinite(readings[month]))
      ? { kwh: sumMonths(lastYear), start: lastYear[0], end: latest } : null,
    boiler: Number.isFinite(before) && Number.isFinite(after) ? { before, after } : null
  };
}

export function compareBillInsights(bills) {
  const byMonth = new Map(bills.map(bill => [bill.month, bill]));
  const latest = [...byMonth.keys()].sort().at(-1);
  if (!latest) return null;
  const year = Number(latest.slice(0, 4));
  const priorYear = year - 1;
  const pairs = [...byMonth.keys()].sort().filter(month => month.startsWith(`${year}-`))
    .map(month => [byMonth.get(`${priorYear}${month.slice(4)}`), byMonth.get(month)])
    .filter(([prior]) => prior);
  if (!pairs.length) return null;
  const totals = index => pairs.reduce((sum, pair) => {
    const { kwh, bill, variable } = pair[index];
    return { kwh: sum.kwh + kwh, bill: sum.bill + bill, variable: sum.variable + variable };
  }, { kwh: 0, bill: 0, variable: 0 });
  const months = pairs.map(([, current]) => current.month);
  return { year, priorYear, months, prior: totals(0), current: totals(1) };
}

function relativeChange(value, baseline) {
  if (!baseline || value === baseline) return value === baseline ? 'unchanged' : '';
  return `${percent.format(Math.abs(value / baseline - 1))} ${value < baseline ? 'lower' : 'higher'}`;
}

function changeNote(value, baseline) {
  const change = relativeChange(value, baseline);
  return change ? ` (${change})` : '';
}

export function renderUsageInsights(root, readings) {
  if (!root) return;
  const { annual, boiler } = usageInsights(readings);
  const baseline = seasonalBaseline(readings);
  const baselineResult = root.querySelector('.insight-baseline-result');
  if (baselineResult) baselineResult.textContent = baseline
    ? `${quantity.format(baseline.kwh)} kWh/month · ${baseline.years.join(', ')} (April–October)`
    : 'A full April–October season after 2023 is needed.';
  root.querySelector('.insight-benchmark-result').textContent = annual
    ? `${quantity.format(annual.kwh)} kWh from ${shortLabel(annual.start)} ${annual.start.slice(0, 4)} through ${shortLabel(annual.end)} ${annual.end.slice(0, 4)}${changeNote(annual.kwh, villaBenchmark)}.`
    : 'This comparison needs 12 consecutive monthly readings.';
  const boilerResult = root.querySelector('.insight-boiler-result');
  boilerResult.hidden = !boiler;
  if (boiler) {
    boilerResult.textContent = `Jan–Mar usage went from ${quantity.format(boiler.before)} kWh in 2023 to ${quantity.format(boiler.after)} kWh in 2024${changeNote(boiler.after, boiler.before)}. This comparison uses whole-home readings without adjusting for weather.`;
  }
}

export function renderBillInsights(root, bills) {
  if (!root) return;
  const comparison = compareBillInsights(bills);
  const period = root.querySelector('.insight-bill-period');
  const results = root.querySelector('.insight-bill-results');
  const charges = root.querySelector('.insight-bill-charges');
  results.hidden = !comparison;
  charges.hidden = true;
  if (!comparison) {
    period.textContent = 'A comparison needs bills for matching months in consecutive years.';
    return;
  }
  const { year, priorYear, months, prior, current } = comparison;
  const first = months[0];
  const last = months.at(-1);
  const labels = months.length > 1 && Number(last.slice(5)) - Number(first.slice(5)) + 1 === months.length
    ? `${shortLabel(first)}–${shortLabel(last)}` : months.map(shortLabel).join(', ');
  period.textContent = `${labels} · ${priorYear} to ${year} · VAT included`;
  const formatBill = ore => `${quantity.format(ore / 100)} kr`;
  const rate = value => value.kwh ? `${decimal.format(value.bill / value.kwh / 100)} kr/kWh` : '—';
  results.replaceChildren(...[
    ['Billed usage', `${quantity.format(prior.kwh)} → ${quantity.format(current.kwh)} kWh${changeNote(current.kwh, prior.kwh)}`],
    ['Total bills', `${formatBill(prior.bill)} → ${formatBill(current.bill)}${changeNote(current.bill, prior.bill)}`],
    ['All-in cost', `${rate(prior)} → ${rate(current)}`]
  ].flatMap(([label, value]) => {
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value;
    return [term, description];
  }));
  const increase = current.bill - prior.bill;
  const usageCharges = current.variable - prior.variable;
  if (increase > 0 && usageCharges > 0 && usageCharges <= increase) {
    charges.hidden = false;
    charges.textContent = `Usage-based charges accounted for about ${percent.format(usageCharges / increase)} of the bill increase.`;
  }
}

export function renderVillaComparison(root, comparison) {
  if (!root || !comparison) return;
  for (const field of ["status", "result", "basis"]) {
    root.querySelector(`[data-villa-${field}]`).textContent = comparison[field];
  }
}
