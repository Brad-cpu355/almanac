const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const difference = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const percent = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1 });
const api = '/api/energy-usage';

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

function renderPlot(plot, months, step) {
  const labels = plot.querySelector('.usage-scale');
  labels.replaceChildren(...Array.from({ length: 5 }, (_, i) => {
    const label = document.createElement('span');
    label.textContent = number.format((4 - i) * step);
    return label;
  }));
  const svg = plot.querySelector('svg');
  svg.setAttribute('viewBox', `0 0 ${100 * months.length} 200`);
  svg.innerHTML = ['current', 'prior'].map((key, index) => {
    let path = '';
    const points = [];
    months.forEach((month, i) => {
      const value = month[key];
      if (value === null) return;
      const x = i * 100 + 50;
      const y = 200 * (1 - value / step / 4);
      path += `${i && months[i - 1][key] !== null ? 'L' : 'M'}${x},${y} `;
      points.push(`<path class="usage-point" d="M${x - 1},${y}h2"/>`);
    });
    return `<g class="usage-line usage-line-${index}"><path d="${path}"/>${points.join('')}</g>`;
  }).join('');

  const axis = plot.querySelector('.usage-months');
  axis.style.setProperty('--usage-month-count', months.length);
  axis.replaceChildren(...months.map(({ name, change }) => {
    const label = document.createElement('div');
    const month = document.createElement('span');
    const delta = document.createElement('span');
    month.textContent = name;
    delta.className = 'usage-delta';
    delta.textContent = change === null ? '–' : difference.format(change);
    label.append(month, delta);
    return label;
  }));
}

function renderChart(section, comparison) {
  const { years, months } = comparison;
  renderMetrics(section, comparison);
  const legend = section.querySelectorAll('.usage-key');
  const headings = section.querySelectorAll('thead th');
  years.forEach((year, index) => {
    legend[index].textContent = year;
    headings[index + 1].textContent = year;
  });
  const maxKwh = Math.max(...months.flatMap(({ current, prior }) => [current ?? 0, prior ?? 0]));
  const step = Math.max(100, Math.ceil(maxKwh / 400) * 100);
  const plots = section.querySelectorAll('.usage-chart');
  [months, months.slice(0, 6), months.slice(6)].forEach((group, i) => renderPlot(plots[i], group, step));

  const table = section.querySelector('tbody');
  table.replaceChildren();
  months.forEach(({ name, current, prior, change }) => {
    const row = table.insertRow();
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = name;
    row.append(heading);
    row.insertCell().textContent = current === null ? '–' : number.format(current);
    row.insertCell().textContent = prior === null ? '–' : number.format(prior);
    row.insertCell().textContent = change === null ? '–' : difference.format(change);
  });
  section.hidden = false;
}

const section = globalThis.document?.getElementById('monthly-usage');
if (section) {
  const status = document.querySelector('.usage-status');
  const selector = document.getElementById('analysis-comparison-year');
  const storageKey = 'home-energy-comparison-year';
  let preferredYear = '';
  try { preferredYear = window.sessionStorage.getItem(storageKey) ?? ''; } catch {}
  let readings = {};
  let loading = false;
  let renderedReadings;

  function draw() {
    const comparison = compareMonthlyUsage(readings, selector.value ? Number(selector.value) : undefined);
    if (comparison) renderChart(section, comparison);
    section.hidden = !comparison;
  }

  function updateYears() {
    const years = [...new Set(Object.keys(readings).map(month => Number(month.slice(0, 4))))].sort((a, b) => b - a);
    const [latest, ...earlierYears] = years;
    const historical = earlierYears.filter(year => years.includes(year - 1));
    const options = [['', latest ? 'Latest (' + latest + ' vs ' + (latest - 1) + ')' : 'No readings']];
    for (const year of historical) options.push([String(year), year + ' vs ' + (year - 1)]);
    selector.replaceChildren(...options.map(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    }));
    selector.value = historical.includes(Number(preferredYear)) ? preferredYear : '';
    selector.disabled = !historical.length;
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
  void refresh();
}
