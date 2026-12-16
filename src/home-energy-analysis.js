import { vaultAccess } from "./vault.js";

const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Usage analysis · Home Energy</title>
  <link rel="stylesheet" href="/home-energy/analysis.css?v=2">
  <script type="module" src="/home-energy/monthly-usage.mjs?v=5"></script>
</head>
<body>
<main class="energy-analysis-layout">
  <header>
    <a href="/home-energy/">← Home Energy</a>
    <h1>Usage analysis</h1>
    <p>Malmö · Household electricity</p>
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
        <table>
          <caption>Electricity usage and change in kWh</caption>
          <thead><tr><th scope="col">Month</th><th scope="col"></th><th scope="col"></th><th scope="col">Change</th></tr></thead>
          <tbody></tbody>
        </table>
      </details>
    </section>
  </div>
</main>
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
  return new Response(request.method === "HEAD" ? null : page, { headers });
}

