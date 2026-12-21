import { householdMarkup, renderHousehold } from "./eon-household.mjs?v=1";

const date = new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Stockholm"});
const number = new Intl.NumberFormat("en-GB",{maximumFractionDigits:1});

export function elpatronMarkup(form = "") {
  return `<details id="elpatron-comparison" class="energy-breakdown analysis-disclosure">
    <summary><h2>Elpatron on/off comparison</h2></summary>
    <p class="elpatron-summary"></p>
    <p class="energy-breakdown-note">Compares space-heating electricity only. Weather adjustment assumes heating demand is proportional to the difference between indoor and outdoor temperature, using the recorded on periods as the reference. Wind, solar gains, indoor comfort and heat-pump efficiency can also affect the result.</p>
    <div class="usage-table-scroll" tabindex="0" role="region" aria-label="Elpatron measurement periods">
      <table class="elpatron-table"><thead><tr><th>Period / setting</th><th>Outdoor</th><th>Heating kWh/day</th><th>Adjusted saving/day</th></tr></thead><tbody></tbody></table>
    </div>
    <p class="energy-breakdown-note">Outdoor data: <a href="https://opendata-download-metobs.smhi.se/api/version/latest/parameter/1/station/52350/period/latest-months/data.json">SMHI Malmö A hourly observations</a>. Estimated final hours and manually entered averages are labelled below each period.</p>
    ${form}
    ${householdMarkup(Boolean(form))}
  </details>`;
}

export function compareElpatron(periods) {
  const rows=periods.map(period=>{
    const hours=(period.end-period.start)/3600000;
    const degrees=Math.max(0,period.indoor-period.outdoor);
    return {...period,hours,degrees,perDay:period.heatingKwh/hours*24};
  });
  const baseline=rows.filter(row=>row.mode==="on"&&row.degrees>0);
  const degreeHours=baseline.reduce((sum,row)=>sum+row.hours*row.degrees,0);
  const rate=degreeHours?baseline.reduce((sum,row)=>sum+row.heatingKwh,0)/degreeHours:null;
  return rows.map(row=>{
    const expected=row.mode==="off"&&rate!==null&&row.degrees>0?rate*row.degrees*24:null;
    return {...row,expected,saving:expected===null?null:expected-row.perDay,
      savingPercent:expected>0?100*(expected-row.perDay)/expected:null};
  });
}
function cell(tag,text){const node=document.createElement(tag);node.textContent=text;return node;}
export function renderElpatron(section,periods,bills=[],householdReadings=[],householdTotals=[]) {
  if(!section)return;
  const rows=compareElpatron(periods);
  const latest=rows.findLast(row=>row.mode==="off"&&row.savingPercent!==null);
  const bill=bills.filter(b=>b.kwh>0&&Number.isFinite(b.variable)&&b.variable>=0).sort((a,b)=>a.month.localeCompare(b.month)).at(-1);
  section.querySelector(".elpatron-summary").textContent=latest
    ? `Latest off period: ${number.format(latest.saving)} kWh/day weather-adjusted saving (${number.format(latest.savingPercent)}%).`+
      (bill?` At the ${bill.month} usage rate: about ${number.format(latest.saving*bill.variable/100/bill.kwh)} kr/day.`:"")
    : "Add on and off measurement periods to calculate weather-adjusted savings.";
  section.querySelector(".elpatron-table tbody").replaceChildren(...rows.map(row=>{
    const tr=document.createElement("tr");
    const period=cell("th",`${date.format(row.start)} – ${date.format(row.end)} · ${row.mode.toUpperCase()}`);
    period.scope="row";
    period.append(cell("small",`${row.source}${row.tailMinutes? ` · last ${number.format(row.tailMinutes)} min estimated`:""} · Indoor ${number.format(row.indoor)}°C`));
    tr.append(period,cell("td",`${number.format(row.outdoor)}°C`),cell("td",number.format(row.perDay)),
      cell("td",row.savingPercent===null?"—":`${number.format(row.saving)} kWh (${number.format(row.savingPercent)}%)`));
    return tr;
  }));
  renderHousehold(section.querySelector("#eon-household"),householdReadings,householdTotals);
}
