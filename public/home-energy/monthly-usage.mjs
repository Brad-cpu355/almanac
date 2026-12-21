import { renderUsageInsights, seasonalBaseline } from "./energy-insights.mjs?v=3";

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const difference = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const percent = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1 });
const percentDifference = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const api = '/api/energy-usage';

function recordedYears(readings) {
  return [...new Set(Object.keys(readings).map(month => Number(month.slice(0, 4))))].sort((a, b) => b - a);
}

function monthCoverage(months) {
  const first = months[0]?.name;
  const last = months.at(-1)?.name;
  if (!first) return 'No matching months';
  if (first === last) return first;
  return monthNames.indexOf(last) - monthNames.indexOf(first) + 1 === months.length
    ? `${first}–${last}`
    : `${months.length} months through ${last}`;
}

export function compareMonthlyUsage(readings, comparisonYear) {
  const latest = Object.keys(readings).sort().at(-1);
  if (!latest) return null;
  const year = comparisonYear ?? Number(latest.slice(0, 4));
  const years = [year, year - 1];
  const months = monthNames.map((name, index) => {
    const key = String(index + 1).padStart(2, '0');
    const [current, prior] = years.map(y => readings[`${y}-${key}`] ?? null);
    const change = current === null || prior === null ? null : current - prior;
    return { name, current, prior, change };
  });
  const matched = months.filter(month => month.change !== null);
  const current = matched.reduce((sum, month) => sum + month.current, 0);
  const prior = matched.reduce((sum, month) => sum + month.prior, 0);
  const through = matched.at(-1)?.name;
  const coverage = through && months.indexOf(matched.at(-1)) + 1 === matched.length
    ? (through === 'Jan' ? 'Jan' : `Jan–${through}`)
    : `${matched.length} matched months through ${through}`;
  const biggestIncrease = matched.filter(month => month.change > 0).sort((a, b) => b.change - a.change)[0] ?? null;
  const biggestDecrease = matched.filter(month => month.change < 0).sort((a, b) => a.change - b.change)[0] ?? null;
  return { years, months, coverage, matched: matched.length, current, prior,
    biggestIncrease, biggestDecrease, ytdChange: prior ? (current - prior) / prior : null };
}

export function summarizeYearOverYear(readings) {
  return recordedYears(readings).map(year => {
    const comparison = compareMonthlyUsage(readings, year);
    const recorded = comparison.months.filter(month => month.current !== null);
    const matched = comparison.months.filter(month => month.change !== null);
    return {
      year,
      usage: recorded.reduce((total, month) => total + month.current, 0),
      recordedPeriod: monthCoverage(recorded),
      change: matched.length ? comparison.current - comparison.prior : null,
      comparisonPeriod: monthCoverage(matched),
      percentChange: comparison.ytdChange
    };
  });
}

export function summarizeComparableTotals(readings) {
  const years = recordedYears(readings);
  const months = years.length >= 2 ? monthNames.flatMap((name, index) => {
    const key = String(index + 1).padStart(2, '0');
    return years.every(year => readings[`${year}-${key}`] != null) ? [{ name, key }] : [];
  }) : [];
  return {
    yearCount: years.length,
    months: months.map(({ name }) => name),
    totals: months.length ? years.map(year => ({
      year,
      kwh: months.reduce((total, { key }) => total + readings[`${year}-${key}`], 0)
    })) : []
  };
}

function renderComparableTotals(figure, readings) {
  const { yearCount, months, totals } = summarizeComparableTotals(readings);
  const period = figure.querySelector('.analysis-comparable-period');
  const bars = figure.querySelector('.analysis-comparable-bars');
  bars.replaceChildren();
  if (!totals.length) {
    period.textContent = yearCount < 2 ? 'Readings from two years are needed.' : 'No months have readings in every year.';
    return;
  }
  const first = months[0];
  const last = months.at(-1);
  const span = monthNames.indexOf(last) - monthNames.indexOf(first) + 1;
  const label = months.length === 1 ? first
    : span === months.length ? `${first}–${last}` : months.join(', ');
  period.textContent = `${label} in every year`;
  const max = Math.max(...totals.map(({ kwh }) => kwh));
  for (const { year, kwh } of totals) {
    const row = document.createElement('li');
    const name = document.createElement('strong');
    const track = document.createElement('span');
    const bar = document.createElement('span');
    const value = document.createElement('span');
    name.textContent = year;
    track.className = 'analysis-comparable-track';
    track.setAttribute('aria-hidden', 'true');
    bar.className = 'analysis-comparable-bar';
    bar.style.width = `${max ? kwh / max * 100 : 0}%`;
    value.textContent = `${number.format(kwh)} kWh`;
    track.append(bar);
    row.append(name, track, value);
    bars.append(row);
  }
}

function renderYearOverYear(section, readings) {
  const years = summarizeYearOverYear(readings);
  const latest = Object.keys(readings).sort().at(-1);
  section.querySelector(".analysis-latest-usage").textContent = latest
    ? 'Latest recorded usage month · ' + monthNames[Number(latest.slice(5)) - 1] + ' ' + latest.slice(0, 4)
    : '';
  const comparable = section.querySelector('#analysis-comparable-totals');
  if (comparable) renderComparableTotals(comparable, readings);
  const table = section.querySelector('tbody');
  table.replaceChildren();
  for (const { year, usage, recordedPeriod, change, comparisonPeriod, percentChange } of years) {
    const row = table.insertRow();
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = year;
    row.append(heading);
    const usageCell = row.insertCell();
    usageCell.textContent = `${number.format(usage)} kWh`;
    const usageNote = document.createElement('small');
    usageNote.textContent = recordedPeriod;
    usageCell.append(usageNote);
    const changeCell = row.insertCell();
    changeCell.textContent = change === null ? '–' : `${difference.format(change)} kWh`;
    const changeNote = document.createElement('small');
    changeNote.textContent = change === null ? comparisonPeriod
      : `${percentChange === null ? 'Prior year: 0 kWh' : percentDifference.format(percentChange)} · ${comparisonPeriod}`;
    changeCell.append(changeNote);
  }
  section.hidden = !years.length;
}

function renderMetrics(section, comparison) {
  const { years: [year, lastYear], coverage, matched, current, prior, ytdChange, biggestIncrease, biggestDecrease } = comparison;
  const show = (metric, value, context) => {
    section.querySelector(`.usage-${metric}-value`).textContent = value;
    section.querySelector(`.usage-${metric}-context`).textContent = context;
  };
  if (!matched) show('ytd', 'No comparison yet', `No matching months in ${lastYear}.`);
  else {
    let value = 'Prior year: 0 kWh';
    if (ytdChange !== null) {
      const magnitude = percent.format(Math.abs(ytdChange));
      value = ytdChange === 0 ? '0% change' : `${magnitude} ${ytdChange < 0 ? 'lower' : 'higher'}`;
    }
    show('ytd', value, `${coverage} · ${number.format(current)} kWh in ${year} vs ${number.format(prior)} kWh in ${lastYear}`);
  }
  for (const [metric, month] of [['increase', biggestIncrease], ['decrease', biggestDecrease]]) {
    if (month) show(metric, `${difference.format(month.change)} kWh`, `${month.name} ${year} vs ${month.name} ${lastYear}`);
    else show(metric, 'None', matched ? 'Across the matched months.' : 'No matched months yet.');
  }
}

const colors = ['var(--usage-current)', 'var(--usage-prior)', '#8dd9f2', '#f1a8da', '#f9df92', '#bcb1ff'];
const patterns = ['', '5 4', '10 4 2 4', '2 5', '12 5', '7 3 2 3'];

export function buildUsageChart(readings, comparison, allYears = false) {
  const years = allYears ? recordedYears(readings) : comparison.years;
  return { years, months: monthlySeries(readings, years, allYears ? undefined : comparison.months), allYears };
}

function monthlySeries(readings, years, comparisonMonths) {
  return monthNames.map((name, index) => {
    const key = String(index + 1).padStart(2, '0');
    return {
      name,
      values: years.map(year => readings[year + '-' + key] ?? null),
      change: comparisonMonths?.[index].change
    };
  });
}

function renderPlot(plot, months, step, series, baseline) {
  const labels = plot.querySelector('.usage-scale');
  labels.replaceChildren(...Array.from({ length: 5 }, (_, i) => {
    const label = document.createElement('span');
    label.textContent = number.format((4 - i) * step);
    return label;
  }));
  const svg = plot.querySelector('svg');
  svg.setAttribute('viewBox', '0 0 ' + (100 * months.length) + ' 200');
  svg.innerHTML = series.map(({ color, pattern }, seriesIndex) => {
    let path = '';
    const points = [];
    months.forEach((month, i) => {
      const value = month.values[seriesIndex];
      if (value === null) return;
      const x = i * 100 + 50;
      const y = 200 * (1 - value / step / 4);
      path += (i && months[i - 1].values[seriesIndex] !== null ? 'L' : 'M') + x + ',' + y + ' ';
      points.push('<path class="usage-point" d="M' + (x - 1) + ',' + y + 'h2"/>');
    });
    return '<g class="usage-line" style="stroke:' + color + (pattern ? ';stroke-dasharray:' + pattern : '') +
      '"><path d="' + path + '"/>' + points.join('') + '</g>';
  }).join('');
  if (baseline) {
    const y = 200 * (1 - baseline.kwh / (step * 4));
    svg.insertAdjacentHTML('beforeend', `<path class="usage-baseline-line" d="M0,${y} H${months.length*100}"/>`);
  }

  const axis = plot.querySelector('.usage-months');
  axis.style.setProperty('--usage-month-count', months.length);
  axis.replaceChildren(...months.map(({ name, change }) => {
    const label = document.createElement('div');
    const month = document.createElement('span');
    month.textContent = name;
    label.append(month);
    if (change !== undefined) {
      const delta = document.createElement('span');
      delta.className = 'usage-delta';
      delta.textContent = change === null ? '–' : difference.format(change);
      label.append(delta);
    }
    return label;
  }));
}

function headingCell(text, scope) {
  const heading = document.createElement('th');
  heading.scope = scope;
  heading.textContent = text;
  return heading;
}

function renderChart(section, readings, comparison, allYears) {
  const { years, months } = buildUsageChart(readings, comparison, allYears);
  renderMetrics(section, comparison);
  section.querySelector('.usage-axis-note').textContent = allYears
    ? 'kWh · One line per recorded year'
    : 'kWh · Change from the same month last year shown under each month';
  renderMonthlySeries(section, years, months, { showChange: !allYears, baseline: seasonalBaseline(readings) });
  section.hidden = false;
}

function renderMonthlySeries(section, years, months, { showChange = false, formatter = number, axisIncrement = 100, baseline = null }) {
  const series = years.map((year, index) => ({
    year, color: colors[index % colors.length], pattern: patterns[Math.floor(index / colors.length + index) % patterns.length]
  }));
  const legend = section.querySelector('.usage-legend');
  legend.replaceChildren(...series.map(({ year, color, pattern }) => {
    const key = document.createElement('li');
    key.className = 'usage-key';
    key.style.setProperty('--usage-key-color', color);
    key.style.setProperty('--usage-key-style', pattern ? 'dashed' : 'solid');
    key.textContent = year;
    return key;
  }));
  if (baseline) {
    const key = document.createElement('li');
    key.className = 'usage-key';
    key.style.setProperty('--usage-key-color', '#ffffff');
    key.style.setProperty('--usage-key-style', 'dotted');
    key.textContent = `Baseline ${number.format(baseline.kwh)} kWh/month (Apr–Oct, ${baseline.years.join(', ')})`;
    legend.append(key);
  }
  const columns = ['Month', ...years, ...(showChange ? ['Change'] : [])];
  section.querySelector('thead tr').replaceChildren(...columns.map(column => headingCell(column, 'col')));
  const maxValue = Math.max(baseline?.kwh ?? 0, ...months.flatMap(({ values }) => values.map(value => value ?? 0)));
  const step = Math.max(axisIncrement, Math.ceil(maxValue / (4 * axisIncrement)) * axisIncrement);
  const plots = section.querySelectorAll('.usage-chart');
  [months, months.slice(0, 6), months.slice(6)].forEach((group, i) => renderPlot(plots[i], group, step, series, baseline));

  const table = section.querySelector('tbody');
  table.replaceChildren();
  months.forEach(({ name, values, change }) => {
    const row = table.insertRow();
    row.append(headingCell(name, 'row'));
    for (const value of values) row.insertCell().textContent = value === null ? '–' : formatter.format(value);
    if (showChange) row.insertCell().textContent = change === null ? '–' : difference.format(change);
  });
}

const billCurrency = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function renderBillOverlay(panel, bills) {
  panel.hidden = !bills.length;
  if (panel.hidden) return;
  if (!panel.firstElementChild) {
    const plot = '<div class="usage-chart"><div class="usage-scale"></div>' +
      '<svg preserveAspectRatio="none"></svg><div class="usage-months"></div></div>';
    panel.innerHTML = `
      <h3>Monthly costs across years</h3>
      <fieldset class="bill-overlay-measure">
        <legend>Cost measure</legend>
        <label><input type="radio" name="bill-overlay-measure" value="total" checked> Total bill</label>
        <label><input type="radio" name="bill-overlay-measure" value="rate"> Cost per kWh</label>
      </fieldset>
      <ul class="usage-legend" aria-label="Billing years"></ul>
      <p class="usage-axis-note"></p>
      <div class="usage-desktop-plots" aria-hidden="true">${plot}</div>
      <div class="usage-mobile-plots" aria-hidden="true">${plot}${plot}</div>
      <details class="usage-values">
        <summary>Compare monthly values</summary>
        <div class="usage-table-scroll" tabindex="0" role="region" aria-label="Monthly costs by year">
          <table>
            <caption></caption>
            <thead><tr></tr></thead>
            <tbody></tbody>
          </table>
        </div>
      </details>`;
  }
  const control = panel.querySelector('.bill-overlay-measure');
  function draw() {
    const showRate = control.querySelector('input:checked').value === 'rate';
    const values = Object.fromEntries(bills.map(({ month, bill, ratePerKwh }) => {
      const amountInOre = showRate ? ratePerKwh : bill;
      return [month, amountInOre == null ? null : amountInOre / 100];
    }));
    const years = recordedYears(values);
    panel.querySelector('.usage-axis-note').textContent = showRate
      ? 'kr/kWh · Total bill including VAT divided by billed usage'
      : 'kr · Total per billing month, including VAT';
    panel.querySelector('caption').textContent = showRate
      ? 'All-in cost per kWh (kr/kWh)'
      : 'Total bill (kr)';
    renderMonthlySeries(panel, years, monthlySeries(values, years), {
      formatter: billCurrency,
      axisIncrement: showRate ? 0.1 : 100
    });
  }
  control.onchange = draw;
  draw();
}

const section = globalThis.document?.getElementById('monthly-usage');
if (section) {
  const status = document.querySelector('.usage-status');
  const selector = document.getElementById('analysis-comparison-year');
  const yearOverYear = document.getElementById('analysis-year-over-year');
  const storageKey = 'home-energy-comparison-year';
  let preferredYear = '';
  try { preferredYear = window.sessionStorage.getItem(storageKey) ?? ''; } catch {}
  let readings = {};
  let loading = false;
  let renderedReadings;

  function draw() {
    const allYears = selector.value === 'all';
    const comparison = compareMonthlyUsage(readings, !allYears && selector.value ? Number(selector.value) : undefined);
    if (comparison) renderChart(section, readings, comparison, allYears);
    section.hidden = !comparison;
  }

  function updateYears() {
    const years = [...new Set(Object.keys(readings).map(month => Number(month.slice(0, 4))))].sort((a, b) => b - a);
    const [latest] = years;
    const options = [['', latest ? 'Latest (' + latest + ' vs ' + (latest - 1) + ')' : 'No readings']];
    if (years.length > 1) options.push(['all', 'All recorded years']);
    for (const year of years) options.push([String(year), year + ' vs ' + (year - 1)]);
    selector.replaceChildren(...options.map(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    }));
    selector.value = options.some(([value]) => value === preferredYear) ? preferredYear : '';
    selector.disabled = !years.length;
  }

  async function refresh() {
    if (loading) return;
    loading = true;
    try {
      const response = await fetch(api, { cache: 'no-store' });
      if (!response.ok) throw new Error('Usage is unavailable. Check your Almanac sign-in and try again.');
      const { readings: incoming } = await response.json();
      const snapshot = JSON.stringify(incoming);
      if (snapshot !== renderedReadings) {
        readings = incoming;
        updateYears();
        draw();
        if (yearOverYear) renderYearOverYear(yearOverYear, readings);
        renderUsageInsights(document.querySelector('.energy-insights'), readings);
        renderedReadings = snapshot;
      }
      status.textContent = section.hidden ? 'Save your first reading using the Home Energy updater on your PC.' : '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      loading = false;
    }
  }

  selector.addEventListener('change', () => {
    preferredYear = selector.value;
    try {
      if (preferredYear) window.sessionStorage.setItem(storageKey, preferredYear);
      else window.sessionStorage.removeItem(storageKey);
    } catch {}
    draw();
  });
  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', refresh);
  window.setInterval(() => { if (!document.hidden) void refresh(); }, 20000);
  void refresh();
}
