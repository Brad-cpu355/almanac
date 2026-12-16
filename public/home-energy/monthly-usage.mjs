const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const difference = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const percent = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1 });
const api = '/api/energy-usage';

export function compareMonthlyUsage(readings) {
  const latest = Object.keys(readings).sort().at(-1);
  if (!latest) return null;
  const year = Number(latest.slice(0, 4));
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
  return { years, months, coverage, matched: matched.length, ytdChange: prior ? (current - prior) / prior : null };
}

function summaryText({ years: [year, lastYear], coverage, matched, ytdChange }) {
  if (!matched) return `Year to date · No matching months in ${lastYear}`;
  const period = `${coverage} ${year} vs ${lastYear}`;
  if (ytdChange === null) return `Year to date · ${period} · Prior-year usage was zero`;
  const magnitude = percent.format(Math.abs(ytdChange));
  const direction = ytdChange === 0 ? '0% change' : `${magnitude} ${ytdChange < 0 ? 'lower' : 'higher'}`;
  return `Year to date · ${direction} · ${period}`;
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

function renderChart(section, { years, months, ...summary }) {
  section.querySelector('.usage-ytd').textContent = summaryText({ years, ...summary });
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
  section.querySelector('.usage-results').hidden = false;
}

const section = globalThis.document?.getElementById('monthly-usage');
if (section) {
  const status = section.querySelector('[role="status"]');
  let loading = false;
  async function refresh() {
    if (loading) return;
    loading = true;
    try {
      const response = await fetch(api, { cache: 'no-store' });
      if (!response.ok) throw new Error('Usage is unavailable. Check your Almanac sign-in and try again.');
      const comparison = compareMonthlyUsage((await response.json()).readings);
      if (comparison) renderChart(section, comparison);
      status.textContent = comparison ? '' : 'Save your first reading using the Home Energy updater on your PC.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      loading = false;
    }
  }

  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', refresh);
  void refresh();
}
