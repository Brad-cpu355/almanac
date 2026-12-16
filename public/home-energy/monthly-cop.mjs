const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const stockholmMonth = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", timeZone: "Europe/Stockholm" });
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const ratio = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const copChartMarkup = `
      <details id="monthly-cop" class="monthly-cop analysis-disclosure">
        <summary>Monthly COP</summary>
        <p>Heat delivered ÷ electricity consumed. Higher means more heat per kWh of electricity. Combined COP uses the totals for space heating and hot water.</p>
        <p class="monthly-cop-empty">Add heat delivered and electricity consumed for the same month to compare COP.</p>
        <ol class="monthly-cop-months"></ol>
      </details>`;

const validEnergy = value => Number.isFinite(value) && value >= 0;

function calculateCop(delivered, consumed) {
  if (!validEnergy(delivered) || !validEnergy(consumed) || consumed === 0) return null;
  const cop = delivered / consumed;
  return Number.isFinite(cop) ? cop : null;
}

export function summarizeMonthlyCop(readings, now = new Date()) {
  const parts = stockholmMonth.formatToParts(now);
  const currentMonth = `${parts.find(part => part.type === "year").value}-${parts.find(part => part.type === "month").value}`;
  const months = new Map();
  for (const reading of readings) {
    if (!monthPattern.test(reading.month) || reading.month > currentMonth ||
        (reading.kind !== "heat" && reading.kind !== "electricity")) continue;
    if (!months.has(reading.month)) months.set(reading.month, {});
    months.get(reading.month)[reading.kind] = reading;
  }
  return [...months.entries()]
    .filter(([, { heat, electricity }]) => heat && electricity)
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, { heat, electricity }]) => ({
      month,
      provisional: month === currentMonth || heat.complete === false || electricity.complete === false,
      heating: calculateCop(heat.heating, electricity.heating),
      hotWater: calculateCop(heat.hotWater, electricity.hotWater),
      combined: [heat.heating, heat.hotWater, electricity.heating, electricity.hotWater].every(validEnergy)
        ? calculateCop(heat.heating + heat.hotWater, electricity.heating + electricity.hotWater)
        : null
    }));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function seriesRow(term, key, value, scale) {
  const label = element("dt", "", term);
  const result = element("dd", "monthly-cop-value");
  if (value !== null) {
    const track = element("span", "monthly-cop-track");
    track.setAttribute("aria-hidden", "true");
    const bar = element("span", `monthly-cop-bar monthly-cop-${key}`);
    bar.style.width = `${value / scale * 100}%`;
    track.append(bar);
    result.append(track, element("strong", "", ratio.format(value)));
  } else {
    result.append(element("span", "monthly-cop-unavailable", "Unavailable"));
  }
  return [label, result];
}

export function renderMonthlyCop(section, readings) {
  const months = summarizeMonthlyCop(readings);
  section.querySelector(".monthly-cop-empty").hidden = months.length > 0;
  const max = months.reduce((scale, { heating, hotWater, combined }) => Math.max(scale, heating ?? 0, hotWater ?? 0, combined ?? 0), 1);
  section.querySelector(".monthly-cop-months").replaceChildren(...months.map(({ month, provisional, heating, hotWater, combined }) => {
    const row = element("li");
    const heading = element("h4", "", monthLabel.format(new Date(`${month}-01T00:00:00Z`)));
    if (provisional) heading.append(element("small", "", "Provisional"));
    const values = element("dl");
    values.append(
      ...seriesRow("Space heating", "heating", heating, max),
      ...seriesRow("Hot water", "water", hotWater, max),
      ...seriesRow("Combined", "combined", combined, max)
    );
    row.append(heading, values);
    return row;
  }));
}
