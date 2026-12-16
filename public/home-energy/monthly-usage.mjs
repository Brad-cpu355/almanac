const storageKey = 'home-energy-monthly-usage-v1';
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthPattern = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/;
const number = new Intl.NumberFormat('en-GB');

export function parseMonthlyUsage(csv) {
  const [header, ...lines] = csv.trim().split(/\r?\n/).filter(line => line.trim());
  if (header?.toLowerCase().replace(/\s/g, '') !== 'month,kwh' || lines.length === 0) {
    throw new Error('Use a CSV with month,kwh as the header and at least one reading.');
  }
  const readings = new Map();
  for (const [index, line] of lines.entries()) {
    const [month, usage, ...extra] = line.split(',').map(value => value.trim());
    const kwh = Number(usage);
    if (!monthPattern.test(month) || !usage || !Number.isFinite(kwh) || kwh < 0 || extra.length) {
      throw new Error(`Check row ${index + 2}. Use YYYY-MM and a non-negative kWh value.`);
    }
    if (readings.has(month)) throw new Error(`CSV contains two readings for ${month}.`);
    readings.set(month, kwh);
  }
  return readings;
}

export function compareMonthlyUsage(readings) {
  const latest = [...readings.keys()].sort().at(-1);
  if (!latest) return null;
  const year = Number(latest.slice(0, 4));
  const years = [year, year - 1];
  const series = years.map(y => monthNames.map((_, month) =>
    readings.get(`${y}-${String(month + 1).padStart(2, '0')}`) ?? null));
  return { years, series };
}

function readStoredUsage() {
  try {
    return parseMonthlyUsage(localStorage.getItem(storageKey) ?? '');
  } catch {
    return new Map();
  }
}

function renderChart(section, comparison) {
  const { years, series } = comparison;
  const svg = section.querySelector('svg');
  const labels = section.querySelector('.usage-scale');
  const maxKwh = Math.max(...series.flat().filter(value => value !== null));
  const step = Math.max(1, Math.ceil(maxKwh / 4 / 100) * 100);
  const ceiling = step * 4;
  const vertical = value => 200 * (1 - value / ceiling);

  labels.replaceChildren(...Array.from({ length: 5 }, (_, i) => {
    const label = document.createElement('span');
    label.textContent = number.format((4 - i) * step);
    return label;
  }));
  svg.innerHTML = series.map((values, index) => {
    let path = '';
    const points = [];
    values.forEach((value, month) => {
      if (value === null) return;
      const x = month * 100 + 50;
      const y = vertical(value);
      path += `${month && values[month - 1] !== null ? 'L' : 'M'}${x},${y} `;
      points.push(`<path class="usage-point" d="M${x - 1},${y}h2"/>`);
    });
    return `<g class="usage-line usage-line-${index}"><path d="${path}"/>${points.join('')}</g>`;
  }).join('');

  section.querySelector('.usage-years').textContent = `${years[0]} and ${years[1]} monthly electricity usage`;
  const legend = section.querySelectorAll('.usage-key');
  const headings = section.querySelectorAll('thead th');
  years.forEach((year, index) => {
    legend[index].textContent = year;
    headings[index + 1].textContent = year;
  });
  const table = section.querySelector('tbody');
  table.replaceChildren();
  monthNames.forEach((month, index) => {
    const row = table.insertRow();
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = month;
    row.append(heading);
    series.forEach(values => {
      row.insertCell().textContent = values[index] === null ? 'Unavailable' : number.format(values[index]);
    });
  });
  section.querySelector('.usage-results').hidden = false;
}

const section = globalThis.document?.getElementById('monthly-usage');
if (section) {
  const input = section.querySelector('input[type="file"]');
  const status = section.querySelector('[role="status"]');
  let readings = readStoredUsage();
  const saved = compareMonthlyUsage(readings);
  if (saved) {
    renderChart(section, saved);
    status.textContent = '';
  }

  input.addEventListener('change', async () => {
    const [file] = input.files;
    if (!file) return;
    input.disabled = true;
    try {
      const imported = parseMonthlyUsage(await file.text());
      readings = new Map([...readings, ...imported]);
      renderChart(section, compareMonthlyUsage(readings));
      try {
        const csv = [...readings].map(([month, kwh]) => `${month},${kwh}`).join('\n');
        localStorage.setItem(storageKey, `month,kwh\n${csv}`);
        status.textContent = 'Monthly readings saved in this browser.';
      } catch {
        status.textContent = 'Readings are displayed for this visit. Browser storage is unavailable.';
      }
    } catch (error) {
      status.textContent = error.message || 'This file could not be read.';
    } finally {
      input.value = '';
      input.disabled = false;
    }
  });
}
