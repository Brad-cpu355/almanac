const heatedArea = 195;
const annualHeatingEstimate = 11_300;
// Swedish Energy Agency 2024 small-house workbook, table 2.19, cell AQ21.
const peerHeatingPerSquareMetre = 60.521749956335803;
const heatingPerSquareMetre = Math.round(annualHeatingEstimate / heatedArea);
const percentBelow = Math.round((1 - annualHeatingEstimate / heatedArea / peerHeatingPerSquareMetre) * 100);
const number = new Intl.NumberFormat('en-GB');

export const villaEstimateMarkup = `
      <h4>Heating and hot water estimate</h4>
      <p><strong>${heatingPerSquareMetre} kWh/m² per year</strong> for your 1952 villa versus <strong>${peerHeatingPerSquareMetre.toFixed(1)} kWh/m²</strong> for the Swedish comparison group. Your estimate is about ${percentBelow}% lower, so the two figures are close.</p>
      <p>The 2024 comparison group is small houses built in 1941–1960 with electric waterborne heating. It includes air-to-water and exhaust-air heat pumps and excludes household electricity.</p>
      <details>
        <summary>How the estimate was calculated</summary>
        <p>About ${number.format(annualHeatingEstimate)} kWh per year across ${heatedArea} m² of heated floor area. The estimate subtracts a year of other electricity use, projected from October and November 2026, from the 12-month household meter total through November 2026. Seasonal pool use can affect that projection.</p>
        <p>The estimate covers the Ecodan and uses the electricity it consumes. The comparison is nationwide and has not been adjusted for local weather.</p>
      </details>
      <a href="https://www.energimyndigheten.se/statistik/officiell-energistatistik/tillforsel-och-anvandning/energistatistik-for-smahus/">Swedish Energy Agency, 2024 workbook, table 2.19</a>`;
