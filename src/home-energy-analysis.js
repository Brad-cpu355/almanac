import { elpatronMarkup } from "../public/home-energy/elpatron-comparison.mjs";
import { elpatronPeriods } from "./elpatron-periods.mjs";
import { deviceInventoryMarkup } from "../public/home-energy/device-inventory.mjs";
import { configuredDeviceInventory } from "./energy-inventory.mjs";
import { monthlyBreakdownMarkup } from "../public/home-energy/monthly-breakdown.mjs";
import { copChartMarkup } from "../public/home-energy/monthly-cop.mjs";
import { insightsMarkup } from "../public/home-energy/energy-insights.mjs";
import { villaComparisonText, villaEstimateMarkup } from "./home-energy-villa-estimate.mjs";
import { vaultAccess } from "./vault.js";
import { readDashboardDetails } from "./energy-dashboard-records.js";

const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Usage analysis · Home Energy</title>
  <link rel="stylesheet" href="/home-energy/analysis.css?v=23">
  <script type="module" src="/home-energy/monthly-usage.mjs?v=13"></script>
  <script type="module" src="/home-energy/analysis-details.mjs?v=24"></script>
  <script type="module" src="/home-energy/smart-plug.mjs?v=3"></script>
  <link rel="stylesheet" href="/home-energy/smart-plug.css?v=2">
</head>
<body>
<main class="energy-analysis-layout">
  <header>
    <a href="/home-energy/">← Home Energy</a>
    <h1>Usage analysis</h1>
    <p class="analysis-page-meta">
      <span>Malmö · Household electricity</span>
      <a href="/projects/energy-efficiency/">Energy Efficiency project ↗</a>
      <span id="analysis-last-sync" class="analysis-sync-stamp" hidden></span>
    </p>
  </header>
  <p class="usage-status" role="status">Loading electricity readings…</p>
  <div id="monthly-usage" class="usage-results" hidden>
    <div class="analysis-comparison-control">
      <label for="analysis-comparison-year">Comparison year</label>
      <select id="analysis-comparison-year"></select>
    </div>
    <dl class="usage-metrics" aria-label="Year-over-year usage">
      <div>
        <dt>Year-to-date change</dt>
        <dd class="usage-ytd-value"></dd>
        <dd class="usage-ytd-context"></dd>
      </div>
      <div>
        <dt>Largest monthly increase</dt>
        <dd class="usage-increase-value"></dd>
        <dd class="usage-increase-context"></dd>
      </div>
      <div>
        <dt>Largest monthly decrease</dt>
        <dd class="usage-decrease-value"></dd>
        <dd class="usage-decrease-context"></dd>
      </div>
    </dl>
    <section class="usage-panel" aria-labelledby="usage-heading">
      <h2 id="usage-heading">Monthly electricity usage</h2>
      <ul class="usage-legend" aria-label="Comparison years"><li class="usage-key"></li><li class="usage-key"></li></ul>
      <p class="usage-axis-note">kWh · Change from the same month last year shown under each month</p>
      <div class="usage-desktop-plots">${plot()}</div>
      <div class="usage-mobile-plots">${plot()}${plot()}</div>
      <details class="usage-values">
        <summary>Monthly readings</summary>
        <div class="usage-table-scroll" tabindex="0" role="region" aria-label="Monthly electricity readings">
        <table>
          <caption>Electricity usage and change in kWh</caption>
          <thead><tr><th scope="col">Month</th><th scope="col"></th><th scope="col"></th><th scope="col">Change</th></tr></thead>
          <tbody></tbody>
        </table>
        </div>
      </details>
    </section>
  </div>

    <section id="analysis-year-over-year" class="analysis-year-over-year" aria-labelledby="analysis-year-over-year-title" hidden>
      <h2 id="analysis-year-over-year-title">Year over year</h2>
      <p class="analysis-latest-usage"></p>
      <figure id="analysis-comparable-totals" class="analysis-comparable-totals">
        <figcaption>
          <strong>Usage for matching months</strong>
          <p class="analysis-comparable-period"></p>
        </figcaption>
        <ul class="analysis-comparable-bars"></ul>
      </figure>
      <p>Changes compare only months recorded in both years.</p>
      <table>
        <thead><tr><th scope="col">Year</th><th scope="col">Recorded usage</th><th scope="col">Change vs prior year</th></tr></thead>
        <tbody></tbody>
      </table>
    </section>
    ${monthlyBreakdownMarkup()}
    ${deviceInventoryMarkup('', true)}
    <details id="smart-plug-monitor" class="analysis-disclosure">
      <summary>Smart plug consumption</summary>
      <details class="smart-plug-assignment">
        <summary>Manage smart plugs</summary>
        <form id="smart-plug-manage" class="smart-plug-controls">
          <label>Plug <select id="smart-plug-manage-select"><option value="">Add new plug…</option></select></label>
          <label>Plug ID <input id="smart-plug-id" required maxlength="48" pattern="[a-z0-9](?:[a-z0-9]|-){0,47}" placeholder="smartplug-2"></label>
          <label>Plug name <input id="smart-plug-label" required maxlength="80" placeholder="SmartPlug 2"></label>
          <button type="submit" id="smart-plug-manage-save">Add plug</button>
        </form>
        <p>Use the same plug ID in Home Assistant's reading payload. Keep it when moving or renaming the plug. New plugs need an appliance assignment and a Home Assistant sensor reporting under this ID.</p>
        <p><a href="https://github.com/Brad-cpu355/almanac/blob/main/docs/smart-plug-energy.md#ha-setup" target="_blank" rel="noopener">Home Assistant reporting setup</a></p>
        <p id="smart-plug-manage-status" role="status"></p>
        <ul id="smart-plug-connections"></ul>
      </details>
      <div class="smart-plug-assignment">
        <h3>Connected appliance</h3>
        <form id="smart-plug-assignment" class="smart-plug-controls">
          <label>Smart plug <select id="smart-plug-physical" required disabled></select></label>
          <label>Currently measuring <select id="smart-plug-target" disabled></select></label>
          <label id="smart-plug-new-label" hidden>Appliance name <input id="smart-plug-new" maxlength="80" placeholder="PC + monitors"></label>
          <button id="smart-plug-assign" type="submit" disabled>Save assignment</button>
        </form>
        <p>Update the assignment when you move a plug. Each appliance keeps its own history. The interval spanning a change is recorded as a gap.</p>
        <p id="smart-plug-assignment-status" role="status"></p>
      </div>
      <div class="smart-plug-controls">
        <label>Appliance history <select id="smart-plug-device"><option value="main-pc">Main PC</option></select></label>
        <label>Period <select id="smart-plug-period">
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option>
          <option value="365">Last 365 days</option>
        </select></label>
        <button id="smart-plug-refresh" type="button">Refresh</button>
      </div>
      <p id="smart-plug-status" role="status">Open to load data.</p>
      <dl class="smart-plug-metrics">
        <div><dt>Recorded energy</dt><dd id="smart-plug-total">—</dd></div>
        <div><dt>Estimated cost</dt><dd id="smart-plug-cost">—</dd></div>
        <div><dt>Latest automatic reading</dt><dd id="smart-plug-last">—</dd></div>
      </dl>
      <p id="smart-plug-empty" hidden>No readings for the selected period.</p>
      <div class="usage-table-scroll">
        <table class="smart-plug-table"><thead><tr><th>Date</th><th>kWh</th><th>SEK</th><th>Coverage</th></tr></thead><tbody id="smart-plug-days"></tbody></table>
      </div>
      <p id="smart-plug-note"></p>
      <details class="smart-plug-import">
        <summary>Import completed day from Smart Life</summary>
        <p>Enter the full daily total for the selected appliance. If the plug measured several appliances that day, its combined Smart Life total cannot be assigned to one appliance. An imported total replaces that day's automatic total in this report.</p>
        <form id="smart-plug-import" class="smart-plug-controls">
          <label>Date <input id="smart-plug-import-day" type="date" required></label>
          <label>kWh <input id="smart-plug-import-kwh" type="number" min="0" max="600" step="any" required></label>
          <button id="smart-plug-submit" type="submit">Save daily reading</button>
        </form>
        <p id="smart-plug-import-status" role="status"></p>
      </details>
    </details>
    ${insightsMarkup(villaEstimateMarkup, true)}
    ${elpatronMarkup(`<details class="energy-breakdown-entry analysis-disclosure">
      <summary>Add or edit a measurement period</summary>
      <form class="energy-breakdown-form" id="elpatron-form">
        <div class="energy-breakdown-form-fields">
          <label>Measurement<select name="period"><option value="">New period</option></select></label>
          <label>Start (local time)<input type="datetime-local" name="start" required></label>
          <label>End (local time)<input type="datetime-local" name="end" required></label>
          <label>Elpatron<select name="mode"><option value="off">Off</option><option value="on">On</option></select></label>
          <label>Heating electricity used (kWh)<input type="number" step="any" min="0" name="heatingKwh" required></label>
          <label>Indoor temperature (°C)<input type="number" step="any" min="0" max="40" name="indoor" value="19" required></label>
          <label>Outdoor average (optional °C)<input type="number" step="any" min="-100" max="100" name="outdoor"></label>
          <button type="submit">Save period</button>
        </div>
        <p>Enter the change in the Ecodan space-heating electricity counter. Leave the outdoor average blank to fetch SMHI Malmö observations automatically.</p>
        <p class="energy-breakdown-save-status" role="status"></p>
      </form>
    </details>`)}
    <section id="analysis-monthly-costs" class="analysis-year-over-year" aria-labelledby="analysis-monthly-costs-title">
      <h2 id="analysis-monthly-costs-title">Monthly electricity costs</h2>
      <p id="analysis-bills-sync" class="analysis-sync-stamp" hidden></p>
      <p>Including VAT. All-in cost per kWh uses the total bill, including fixed charges.</p>
      <p class="analysis-bills-empty" hidden>No bill totals have been added.</p>
      <div id="bill-overlay" class="usage-panel bill-overlay" hidden></div>
      <details class="analysis-disclosure bill-breakdown">
        <summary>Monthly bill breakdown</summary>
        <ul class="analysis-bills"></ul>
      </details>
    </section>
    <section id="analysis-heating-usage" class="analysis-year-over-year" aria-labelledby="analysis-heating-title">
      <h2 id="analysis-heating-title">Space heating vs hot water</h2>
      <p id="analysis-heating-sync" class="analysis-sync-stamp" hidden></p>
      <div class="analysis-comparison-control">
        <label for="analysis-heating-kind">Reading type</label>
        <select id="analysis-heating-kind">
          <option value="heat">Heat delivered</option>
          <option value="electricity">Electricity consumed</option>
        </select>
      </div>
      <section class="analysis-heating-ytd" aria-labelledby="analysis-heating-ytd-title" hidden>
        <h3 id="analysis-heating-ytd-title">Year to date</h3>
        <p class="analysis-heating-ytd-period"></p>
        <strong class="analysis-heating-ytd-total"></strong>
        <div class="analysis-bill-portions"></div>
      </section>
      <details class="analysis-disclosure heating-breakdown">
        <summary class="heating-breakdown-title">Electricity consumed (kWh)</summary>
        <p class="analysis-heating-note" hidden>No readings for this measurement type yet.</p>
        <ul class="analysis-bills"></ul>
      </details>
      ${copChartMarkup}
    </section>
</main>
<!-- analysis-details -->
</body>
</html>`;

function plot() {
  return `<div class="usage-chart" aria-hidden="true">
    <div class="usage-scale"></div>
    <svg preserveAspectRatio="none"></svg>
    <div class="usage-months"></div>
  </div>`;
}

export async function homeEnergyAnalysis(request, env) {
  const owner = await vaultAccess(request, env);
  if (typeof owner !== "string") return owner;
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff"
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  }
  if (request.method === "HEAD") return new Response(null, { headers });
  const { deviceProfiles, deviceArchives, deviceDetails, ...snapshot } = await readDashboardDetails(env.DB, owner);
  snapshot.elpatronPeriods = elpatronPeriods(snapshot.elpatronPeriods);
  snapshot.villaComparison = villaComparisonText(snapshot.heating, snapshot.bills);
  snapshot.deviceInventory = configuredDeviceInventory(deviceProfiles, deviceArchives, deviceDetails);
  if (new URL(request.url).searchParams.get("details") === "1") {
    return Response.json(snapshot, { headers: { "Cache-Control": "private, no-store" } });
  }
  const safeJson = JSON.stringify(snapshot).replaceAll("<", "\\u003c");
  const html = page.replace("<!-- analysis-details -->", () =>
    `<script id="analysis-saved-details" type="application/json">${safeJson}</script>`);
  return new Response(html, { headers });
}


