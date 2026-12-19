const stockholmMonth = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", timeZone: "Europe/Stockholm" });

export function elpatronReading(input) {
  const { start, end, mode, heatingKwh, outdoor, indoor = 19, source = "Entered average", tailMinutes = 0 } = input ?? {};
  if (![start, end].every(value => Number.isSafeInteger(value) && value >= Date.UTC(2000,0,1) && value < Date.UTC(2100,0,1)) ||
      end <= start || !["on","off"].includes(mode) || !Number.isFinite(heatingKwh) || heatingKwh < 0 ||
      !Number.isFinite(outdoor) || outdoor < -100 || outdoor > 100 || !Number.isFinite(indoor) || indoor < 0 || indoor > 40 ||
      !["SMHI hourly","Entered average"].includes(source) || !Number.isFinite(tailMinutes) || tailMinutes < 0 || tailMinutes > 120) return null;
  return { id: String(start), month: stockholmMonth.format(new Date(start)), start, end, mode, heatingKwh, outdoor, indoor, source, tailMinutes };
}
const initial = [
  { start: Date.parse("2026-12-14T18:13:00+01:00"), end: Date.parse("2026-12-16T13:04:00+01:00"), mode:"on", heatingKwh:107, outdoor:4.613247439388046, indoor:19, source:"SMHI hourly" },
  { start: Date.parse("2026-12-16T13:04:00+01:00"), end: Date.parse("2026-12-19T00:28:00+01:00"), mode:"off", heatingKwh:79, outdoor:4.842985409652076, indoor:19, source:"SMHI hourly",tailMinutes:88 }
].map(elpatronReading);
export function elpatronPeriods(readings = []) {
  const periods = new Map(initial.map(period => [period.id,period]));
  for(const period of readings) periods.set(period.id,period);
  return [...periods.values()].sort((a,b)=>a.start-b.start);
}
