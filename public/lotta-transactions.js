import { createTransactionPage } from './transactions.js?v=6';

const stockholm = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' });
const label = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('personal-allowance') : null;

function periods() {
  const [year, month, day] = stockholm.format(new Date()).split('-').map(Number);
  const active = year * 12 + month - 1 - Number(day < 25);
  return Array.from({ length: 24 }, (_, index) => {
    const key = active - index, year = Math.floor(key / 12), month = key % 12;
    const start = new Date(Date.UTC(year, month, 25)), end = new Date(Date.UTC(year, month + 1, 24));
    return { key, active: index === 0, cycleStart: start.toISOString().slice(0, 10), label: `${label.format(start)} – ${label.format(end)}` };
  });
}

const page = createTransactionPage({
  periods,
  allowanceBudget: (_owner, _key, summary) => summary.budgetSource === 'planner' ? summary.monthlyOre : null,
  onChanged: () => { channel?.postMessage('saved'); },
});
page.open();
