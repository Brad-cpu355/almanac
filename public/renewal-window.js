export const active = r => ["active", "review"].includes(r.status);
export const due = r => r.cancellation_deadline || r.renewal_date;
export const daysUntilDue = (r, today) =>
  (Date.parse(due(r)) - Date.parse(today)) / 86400000;
export const needsAttention = (r, today) =>
  active(r) && daysUntilDue(r, today) <= r.reminder_days;
