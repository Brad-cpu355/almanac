const time = (id, name, hours, watts, usage = `${hours} h/day at ${watts} W`) =>
  ({ id, name, watts, hoursPerDay: hours, dailyKwh: hours * watts / 1000, usage });
const cold = (id, name, annualKwh) => ({ id, name, dailyKwh: annualKwh / 365, usage: `${annualKwh} kWh/year assumed` });
const cycle = (id, name, perWeek, kwh) => ({ id, name, dailyKwh: perWeek * kwh / 7, usage: `${perWeek}/week at ${kwh} kWh/cycle` });

export const deviceInventory = [
  { ...time("pc-screens", "PC with two screens (combined history)", 0, 0), measurementOnly: true },
  time("main-pc", "Main PC", 24, 60, "24 h/day at 60 W average, including idle"),
  time("main-pc-screen-1", "Main PC screen 1", 24, 15, "24 h/day at 15 W average, including sleep"),
  time("main-pc-screen-2", "Main PC screen 2", 24, 15, "24 h/day at 15 W average, including sleep"),
  { ...time("pool", "Pool circulation pump", 24, 400, "400 W assumed, 24 h/day June–October"), months: [6, 7, 8, 9, 10] },
  cold("kitchen-fridge", "Kitchen fridge", 190),
  cold("basement-fridge", "Basement fridge", 260),
  cold("freezer", "Freezer", 250),
  time("kettle", "Kettle", 6 / 60, 2400, "6 min/day at 2,400 W"),
  time("coffee-maker", "Coffee maker", 6 / 60, 1100, "6 min/day at 1,100 W"),
  time("oven-stove", "Oven and stove", 1.5, 1200, "1.5 h/day at 1,200 W average while cooking"),
  time("living-tv", "Living room TV", 2, 100),
  time("guest-tv", "Guest room TV", 0, 0, "No active use; standby excluded"),
  time("dehumidifier", "Dehumidifier", 24, 75, "24 h/day at 75 W average, including cycling"),
  { ...cycle("dryer", "Tumble dryer", 4, 2.9), usage: "4/week at 2.9 kWh/cycle; Miele T 298 C, cotton cupboard dry after 1,400 rpm spin" },
  { ...cycle("washer", "Washing machine", 5, 0.8), usage: "5/week at 0.8 kWh/cycle; Miele W 1714 WCS, 40°C cottons" },
  time("xbox", "Xbox (Series S assumed)", 6, 61),
  time("kitchen-extractor", "Kitchen extractor fan", 5 / 60, 100, "5 min/day at 100 W"),
  ...[8, 3, 0.5, 3, 1, 1].map((hours, i) => time(`laptop-${i + 1}`, `Laptop ${i + 1}`, hours, 35)),
  { id: "phones", name: "Five iPhones", dailyKwh: 0.06, usage: "One charge per phone per day assumed" },
  time("apple-tv", "Apple TV", 2, 4, "2 h/day assumed"),
  cold("mini-fridge", "Mini fridge", 120),
  { id: "robot-vacuum", name: "Robot vacuum", dailyKwh: 0.04, usage: "20 min/day; charging energy estimated" },
  { id: "dyson-vacuum", name: "Rechargeable Dyson vacuum", dailyKwh: 0.06, usage: "10 min/day; charging energy estimated" },
  time("kitchen-radio", "Kitchen radio", 8, 4),
  time("pc-one-screen", "PC with one screen", 9, 75, "9 h/day at 75 W for PC and screen"),
  time("wifi-extender", "Wi-Fi and extender", 24, 15, "24 h/day at 15 W combined"),
  time("outdoor-light-all-day", "Outdoor light · 1 light", 24, 8, "1 light for 24 h/day at 8 W, assuming LED"),
  time("outdoor-lights-evening", "Outdoor lights · 5 lights", 6, 5 * 8, "5 lights for 6 h/day at 8 W each, assuming LED"),
  time("indoor-lamps", "Indoor lamps · 14 lamps", 6, 14 * 8, "14 lamps for 6 h/day at 8 W each, assuming LED"),
  time("indoor-light-bulbs", "Indoor light bulbs · 20 bulbs", 3, 20 * 8, "20 bulbs at 8 W each, assuming LED; 3 h/day midpoint of 2–4 h"),
  time("google-home", "Google Home", 24, 3)
];

const deviceIds = new Set(deviceInventory.map(({ id }) => id));
const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
export function deviceReading(input) {
  const { month, device, kwh } = input ?? {};
  if (typeof month !== "string" || !monthPattern.test(month) || !validDeviceId(device) ||
      (kwh !== null && (!Number.isFinite(kwh) || kwh < 0))) return null;
  return { month, device, kwh };
}

const customDeviceId = /^custom-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const validDeviceId = id => typeof id === "string" && (deviceIds.has(id) || customDeviceId.test(id));

export const deviceProfileMonth = "2000-01";

export function deviceProfile(input) {
  const { id, name, watts, hoursPerDay } = input ?? {};
  if (!validDeviceId(id) || typeof name !== "string" || !name.trim() || name.trim().length > 80 ||
      !Number.isFinite(watts) || watts < 0 ||
      !Number.isFinite(hoursPerDay) || hoursPerDay < 0 || hoursPerDay > 24 ||
      !Number.isFinite(watts * hoursPerDay * 31)) return null;
  return { id, name: name.trim(), watts, hoursPerDay };
}

export function deviceDetails(input) {
  const { id, name, description, startMonth, dailyKwh } = input ?? {};
  if (!validDeviceId(id) || typeof name !== "string" || !name.trim() || name.trim().length > 80 ||
      typeof description !== "string" || description.length > 400) return null;
  if (startMonth !== undefined || dailyKwh !== undefined) {
    if (!customDeviceId.test(id) || typeof startMonth !== "string" || !monthPattern.test(startMonth) ||
        !Number.isFinite(dailyKwh) || dailyKwh < 0 || !Number.isFinite(dailyKwh * 31)) return null;
    return { id, name: name.trim(), description: description.trim(), startMonth, dailyKwh };
  }
  return { id, name: name.trim(), description: description.trim() };
}

export function deviceEstimate(input) {
  const { device, month, scope, kwh } = input ?? {};
  if (!validDeviceId(device) || typeof month !== "string" || !monthPattern.test(month) ||
      !["month", "ongoing"].includes(scope) ||
      (kwh !== null && (!Number.isFinite(kwh) || kwh < 0 || !Number.isFinite(kwh * 31)))) return null;
  return { device, month, scope, kwh };
}

export function deviceArchive(input) {
  const { device, month, archived } = input ?? {};
  if (!validDeviceId(device) || typeof month !== "string" || !monthPattern.test(month) || typeof archived !== "boolean") return null;
  return { device, month, archived };
}

export function configuredDeviceInventory(profiles = [], archives = [], details = []) {
  const inventory = new Map(deviceInventory.map(device => [device.id, device]));
  for (const profile of profiles) {
    const baseline = inventory.get(profile.id);
    inventory.set(profile.id, { ...baseline, ...time(profile.id, profile.name, profile.hoursPerDay, profile.watts) });
  }
  for (const detail of details) {
    const baseline = inventory.get(detail.id);
    if (!baseline && detail.dailyKwh === undefined) continue;
    const updated = { ...baseline, id: detail.id, name: detail.name, usage: detail.description };
    if (detail.startMonth !== undefined) {
      updated.startMonth = detail.startMonth;
      updated.dailyKwh = detail.dailyKwh;
    }
    inventory.set(detail.id, updated);
  }
  const historyByDevice = new Map();
  for (const { device, month, archived } of archives) {
    if (!historyByDevice.has(device)) historyByDevice.set(device, []);
    historyByDevice.get(device).push({ month, archived });
  }
  for (const [id, history] of historyByDevice) {
    const device = inventory.get(id);
    if (device) inventory.set(id, { ...device, archiveHistory: history.sort((a, b) => b.month.localeCompare(a.month)) });
  }
  return [...inventory.values()];
}
