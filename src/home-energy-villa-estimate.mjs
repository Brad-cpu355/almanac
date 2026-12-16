const heatedArea = 195;
const initialEstimate = 11_300;
// Swedish Energy Agency 2024 small-house workbook, table 2.19, cell AQ21.
const benchmark = 60.521749956335803;
const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const stockholmMonth = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", timeZone: "Europe/Stockholm" });
const monthLabel = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "short", timeZone: "UTC" });
const number = new Intl.NumberFormat("en-GB");

export const villaEstimateMarkup = `
      <h4>Heating and hot water comparison</h4>
      <p data-villa-status><strong>Estimate</strong> · Loading saved readings…</p>
      <p data-villa-result></p>
      <p data-villa-basis></p>
      <p>The 2024 comparison group is small houses built in 1941–1960 with electric waterborne heating. It includes air-to-water and exhaust-air heat pumps and excludes household electricity.</p>
      <details>
        <summary>How the comparison works</summary>
        <p>For the estimate, the dashboard projects other electricity use from complete months with both an Ecodan reading and a household bill. It subtracts that projection from a 12-month bill total. Seasonal pool use can affect the estimate.</p>
        <p>With 12 consecutive complete Ecodan months, it uses measured electricity for space heating and hot water. It keeps the latest complete 12-month period if a later reading is missing. The nationwide benchmark is not adjusted for local weather.</p>
      </details>
      <a href="https://www.energimyndigheten.se/statistik/officiell-energistatistik/tillforsel-och-anvandning/energistatistik-for-smahus/">Swedish Energy Agency, 2024 workbook, table 2.19</a>`;

export function currentStockholmMonth(now = new Date()) {
  const parts = stockholmMonth.formatToParts(now);
  return `${parts.find(part => part.type === "year").value}-${parts.find(part => part.type === "month").value}`;
}

function monthIndex(month) {
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
}

function lastCompleteYear(readings) {
  let run = [];
  let latestYear = null;
  let previous = -1;
  for (const month of [...readings.keys()].sort()) {
    const index = monthIndex(month);
    if (index !== previous + 1) run = [];
    run.push(month);
    if (run.length >= 12) latestYear = run.slice(-12);
    previous = index;
  }
  return { latestYear, consecutive: run.length };
}

function daysInMonth(month) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
}

function periodLabel(months) {
  const format = month => monthLabel.format(new Date(`${month}-01T00:00:00Z`));
  return `${format(months[0])} to ${format(months.at(-1))}`;
}

export function summarizeVillaComparison(heating, bills, now = new Date()) {
  const currentMonth = currentStockholmMonth(now);
  const closed = month => typeof month === "string" && monthPattern.test(month) && month < currentMonth;
  const ecodan = new Map(heating.filter(({ month, kind, complete, heating, hotWater }) =>
    kind === "electricity" && complete !== false && closed(month) &&
    Number.isFinite(heating) && heating >= 0 && Number.isFinite(hotWater) && hotWater >= 0
  ).map(({ month, heating, hotWater }) => [month, heating + hotWater]));
  const { latestYear, consecutive } = lastCompleteYear(ecodan);
  if (latestYear) {
    return {
      mode: "measured",
      kwh: latestYear.reduce((sum, month) => sum + ecodan.get(month), 0),
      months: latestYear,
      consecutive
    };
  }

  const wholeHome = new Map(bills.filter(({ month, kwh }) => closed(month) && Number.isFinite(kwh) && kwh >= 0)
    .map(({ month, kwh }) => [month, kwh]));
  const months = lastCompleteYear(wholeHome).latestYear ?? [];
  const paired = months.filter(month => ecodan.has(month) && ecodan.get(month) <= wholeHome.get(month));
  const result = { mode: "estimate", kwh: initialEstimate, months, consecutive, paired: paired.length, recalculated: false };
  if (paired.length < 2) return result;
  const pairedDays = paired.reduce((sum, month) => sum + daysInMonth(month), 0);
  const days = months.reduce((sum, month) => sum + daysInMonth(month), 0);
  const otherUsage = paired.reduce((sum, month) => sum + wholeHome.get(month) - ecodan.get(month), 0);
  const total = months.reduce((sum, month) => sum + wholeHome.get(month), 0);
  const estimatedKwh = total - otherUsage / pairedDays * days;
  if (estimatedKwh < 0) return result;
  return { ...result, kwh: Math.round(estimatedKwh / 100) * 100, recalculated: true };
}

export function villaComparisonText(heating, bills, now) {
  const result = summarizeVillaComparison(heating, bills, now);
  const intensity = result.kwh / heatedArea;
  const difference = Math.round((intensity / benchmark - 1) * 100);
  const direction = difference === 0 ? "about the same as" : `about ${Math.abs(difference)}% ${difference < 0 ? "below" : "above"}`;
  const comparison = `${number.format(result.kwh)} kWh per year across ${heatedArea} m², or ${number.format(intensity)} kWh/m² per year. That is ${direction} the benchmark of ${benchmark.toFixed(1)} kWh/m².`;
  if (result.mode === "measured") {
    return { status: "Measured usage", result: comparison, basis: `${periodLabel(result.months)} · 12 complete Ecodan months.` };
  }
  const progress = `${result.consecutive} of 12 consecutive complete Ecodan months.`;
  const basis = result.recalculated
    ? `${progress} Estimate based on ${result.paired} matched months within ${periodLabel(result.months)}.`
    : `${progress} Showing the original estimate until enough complete months can be matched to bills.`;
  return { status: "Estimate", result: comparison, basis };
}
