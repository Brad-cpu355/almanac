import { elpatronReading } from "./elpatron-periods.mjs";
import { deviceArchive, deviceDetails, deviceEstimate, deviceProfile, deviceProfileMonth, deviceReading } from "./energy-inventory.mjs";
import { allocationReading } from "./energy-allocations.mjs";
import { householdReading, householdTotal } from "../public/home-energy/eon-household.mjs";

const monthPattern = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/;

export async function ensureDashboardRecords(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS energy_insight_notes (
      owner TEXT PRIMARY KEY NOT NULL, notes TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS energy_dashboard_details (
      owner TEXT PRIMARY KEY NOT NULL, snapshot TEXT NOT NULL CHECK (json_valid(snapshot))
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS energy_dashboard_records (
      owner TEXT NOT NULL, category TEXT NOT NULL, month TEXT NOT NULL,
      body TEXT NOT NULL CHECK (json_valid(body)), issued_at INTEGER NOT NULL,
      PRIMARY KEY (owner, category, month)
    )`)
  ]);
}

export async function saveDashboardRecord(db, owner, input) {
  const { operation, month, issuedAt } = input;
  if (typeof month !== "string" || !monthPattern.test(month)) return null;
  let category, record;
  if (operation === "bill") {
    const { kwh, bill, fixed, variable, rounding } = input;
    if (!Number.isFinite(kwh) || kwh < 0 ||
        ![bill, fixed, variable].every(cost => Number.isSafeInteger(cost) && cost >= 0) ||
        !Number.isSafeInteger(rounding) || bill !== fixed + variable + rounding) return null;
    category = "bill";
    record = { month, kwh, bill, fixed, variable, rounding, ratePerKwh: kwh ? bill / kwh : null };
  } else if (operation === "allocation") {
    record = allocationReading(input);
    if (!record) return null;
    category = "allocation";
  } else if (operation === "device") {
    record = deviceReading(input);
    if (!record) return null;
    category = `device:${record.device}`;
  } else if (operation === "device-profile") {
    record = deviceProfile(input);
    if (!record || month !== deviceProfileMonth) return null;
    category = `device-profile:${record.id}`;
  } else if (operation === "device-details") {
    record = deviceDetails(input);
    if (!record || month !== deviceProfileMonth) return null;
    category = `device-details:${record.id}`;
  } else if (operation === "device-estimate") {
    record = deviceEstimate(input);
    if (!record) return null;
    category = `device-estimate:${record.device}:${record.scope}`;
  } else if (operation === "device-archive") {
    record = deviceArchive(input);
    if (!record) return null;
    category = `device-archive:${record.device}`;
  } else if (operation === "eon-household") {
    record = householdReading(input);
    if (!record || record.month !== month) return null;
    category = `eon-household:${record.date}`;
  } else if (operation === "eon-household-total") {
    record = householdTotal(input);
    if (!record || record.month !== month) return null;
    category = `eon-household-total:${record.start}:${record.end}`;
  } else if(operation === "elpatron"){
    record=elpatronReading(input);
    if(!record || record.month!==month) return null;
    category=`elpatron:${record.id}`;
  } else {
    const { kind, heating, hotWater, complete } = input;
    if (!["heat", "electricity"].includes(kind) || (complete !== undefined && typeof complete !== "boolean") ||
        ![heating, hotWater].every(kwh => Number.isFinite(kwh) && kwh >= 0) ||
        !Number.isFinite(heating + hotWater)) return null;
    category = kind;
    record = { month, kind, heating, hotWater, ...(complete === undefined ? {} : { complete }) };
  }
  await ensureDashboardRecords(db);
  const result = await db.prepare(`
    INSERT INTO energy_dashboard_records (owner,category,month,body,issued_at)
    SELECT ?1,?2,?3,?4,?5 WHERE ?2 NOT LIKE 'elpatron:%' OR NOT EXISTS (
      SELECT 1 FROM energy_dashboard_records WHERE owner=?1 AND category LIKE 'elpatron:%'
        AND category<>?2 AND json_extract(body,'$.start')<json_extract(?4,'$.end')
        AND json_extract(?4,'$.start')<json_extract(body,'$.end')
    )
    ON CONFLICT(owner,category,month) DO UPDATE SET body=excluded.body,issued_at=excluded.issued_at
    WHERE excluded.issued_at > energy_dashboard_records.issued_at
  `).bind(owner, category, month, JSON.stringify(record), issuedAt).run();
  return { month, category, saved: result.meta.changes === 1 };
}

export async function readDashboardDetails(db, owner) {
  await ensureDashboardRecords(db);
  const original = await db.prepare("SELECT snapshot FROM energy_dashboard_details WHERE owner=?").bind(owner).first();
  const notes = await db.prepare("SELECT notes FROM energy_insight_notes WHERE owner=?").bind(owner).first();
  const { bills = [], heating = [] } = original ? JSON.parse(original.snapshot) : {};
  const billsByMonth = new Map(bills.map(bill => [bill.month, bill]));
  const heatingByKind = new Map(heating.map(reading => [`${reading.month}/${reading.kind}`, reading]));
  const allocations = new Map();
  const deviceReadings = [];
  const deviceProfiles = [];
  const deviceEstimates = [];
  const deviceDetails = [];
  const deviceArchives = [];
  const elpatronPeriods=[];
  const householdReadings = [];
  const householdTotals = [];
  const { results } = await db.prepare("SELECT category,body,issued_at FROM energy_dashboard_records WHERE owner=?").bind(owner).all();
  const syncTimes = { latest: null, bill: null, heat: null, electricity: null };
  for (const { category, body, issued_at } of results) {
    if (Number.isSafeInteger(issued_at)) {
      const syncKind = /^device(?:-profile|-archive|-estimate|-details)?:/.test(category) ? "device" : category;
      if(category.startsWith("elpatron:")) syncTimes.elpatron = Math.max(syncTimes.elpatron ?? 0,issued_at);
      else syncTimes[syncKind] = Math.max(syncTimes[syncKind] ?? 0, issued_at);
      syncTimes.latest = Math.max(syncTimes.latest ?? 0, issued_at);
    }
    const reading = JSON.parse(body);
    if (category === "bill") billsByMonth.set(reading.month, reading);
    else if (category === "allocation") allocations.set(reading.month, reading);
    else if (category.startsWith("device:")) deviceReadings.push(reading);
    else if (category.startsWith("device-profile:")) deviceProfiles.push(reading);
    else if (category.startsWith("device-estimate:")) deviceEstimates.push(reading);
    else if (category.startsWith("device-details:")) deviceDetails.push(reading);
    else if (category.startsWith("device-archive:")) deviceArchives.push(reading);
    else if(category.startsWith("elpatron:")) elpatronPeriods.push(reading);
    else if (category.startsWith("eon-household:")) householdReadings.push(reading);
    else if (category.startsWith("eon-household-total:")) householdTotals.push(reading);
    else heatingByKind.set(`${reading.month}/${reading.kind}`, reading);
  }
  const newestFirst = (a, b) => b.month.localeCompare(a.month);
  return { bills: [...billsByMonth.values()].sort(newestFirst), heating: [...heatingByKind.values()].sort(newestFirst),
    allocations: [...allocations.values()].sort(newestFirst), deviceReadings: deviceReadings.sort(newestFirst), deviceProfiles, deviceArchives, deviceEstimates, deviceDetails, elpatronPeriods, householdReadings, householdTotals, insightNotes: notes?.notes ?? '', syncTimes };
}
