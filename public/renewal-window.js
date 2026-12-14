export const active = r => ["active", "review"].includes(r.status);
export const due = r => r.cancellation_deadline || r.renewal_date;
export const daysUntilDue = (r, today) =>
  (Date.parse(due(r)) - Date.parse(today)) / 86400000;
export const needsAttention = (r, today) =>
  active(r) && daysUntilDue(r, today) <= r.reminder_days;

const vehiclePrefixes = {
  inspection: "Vehicle inspection — ",
  tax: "Vehicle tax — ",
  register_fee: "Road traffic register fee — ",
};

export const vehiclePrefix = kind => Object.hasOwn(vehiclePrefixes, kind) ? vehiclePrefixes[kind] : null;

export function legacyVehicleKind(row) {
  if (row.category !== "Vehicle") return null;
  const name = row.name.toLowerCase();
  return Object.keys(vehiclePrefixes).find(kind => name.startsWith(vehiclePrefixes[kind].toLowerCase())) ?? null;
}

export const vehicleReminderKind = row => row.vehicle_kind ?? legacyVehicleKind(row);

export function reminderDateLabel(row) {
  switch (vehicleReminderKind(row)) {
    case "inspection": return "Inspection deadline";
    case "tax": return "Payment reminder";
    case "register_fee": return "Fee due";
  }
  if (row.category === "Passport") return "Passport expiry";
  if (row.category === "Warranty") return "Warranty expiry";
  return "Renewal";
}

export function nextRecurringDate(date, months) {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next.toISOString().slice(0, 10);
}
