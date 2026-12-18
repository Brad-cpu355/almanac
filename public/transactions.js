import { parseAllowanceCsv } from './allowance-csv.js';

const categories = {
  allowance: 'Personal allowance', groceries: 'Groceries', restaurants: 'Restaurants & cafés',
  fuel: 'Transport — fuel', 'work-travel': 'Transport — Brad’s travel to work', excluded: 'Excluded / transfer',
};
const currency = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' });
const money = ore => currency.format(ore / 100);
const pageSize = 200;
const importDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm' });

export function importConfirmation({ imported, submitted }) {
  const skipped = submitted - imported;
  if (imported === 0) return `Import complete. ${submitted === 1 ? 'The transaction was' : `All ${submitted} transactions were`} already recorded. No new transactions.`;
  const added = `${imported} new transaction${imported === 1 ? '' : 's'} imported.`;
  return `Import complete. ${added}${skipped ? ` ${skipped} already recorded and skipped.` : ''}`;
}

export function lastImportText(entry, accountName) {
  if (!entry || !Number.isFinite(Date.parse(entry.importedAt))) return 'Last import: No imports yet.';
  const skipped = entry.submitted - entry.inserted;
  return `Last import: ${importDate.format(new Date(entry.importedAt))} (Stockholm time)${accountName ? ` · ${accountName}` : ''} · ${entry.inserted} new${skipped ? `, ${skipped} skipped` : ''}`;
}

export function isUnallocated(row) {
  return row.categorySource === 'default';
}

export function createTransactionPage({ periods, allowanceBudget, onChanged }) {
  const find = id => document.getElementById(id);
  const privatePanel = find('transactions-private');
  const status = find('transaction-status');
  const periodPicker = find('transaction-period');
  const allDates = find('transaction-all');
  const filter = find('transaction-filter');
  const search = find('transaction-search');
  const formImport = find('transaction-import');
  const importNotice = find('transaction-import-notice');
  const lastImport = find('transaction-last-import');
  const formAccount = find('transaction-account');
  const formRule = find('transaction-rule');
  let active = false, identity, data, offset = 0, generation = 0, busy = false, selectedKey;

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function options(select, initial) {
    const values = Object.entries(categories).map(([value, name]) => new Option(name, value));
    select.replaceChildren(...(initial ? [new Option(initial, '')] : []), ...values);
  }

  options(filter, 'All categories');
  filter.append(new Option('Unallocated', 'unallocated'));
  options(formRule.elements.category);

  function clearPrivate() {
    identity = undefined;
    data = undefined;
    privatePanel.hidden = true;
    find('transaction-identity').textContent = '';
    for (const id of ['transaction-summary','transaction-list','transaction-rules','transaction-legacy-rules','transaction-imports','transaction-unallocated-count']) find(id).replaceChildren();
    for (const form of [formImport, formAccount, formRule]) form.reset();
    formImport.elements.accountId.replaceChildren();
    importNotice.hidden = true;
    importNotice.textContent = '';
    lastImport.textContent = '';
  }

  function showImportNotice(message, tone) {
    importNotice.textContent = message;
    importNotice.dataset.tone = tone;
    importNotice.hidden = false;
  }

  function renderLatestImport(entry = data?.imports?.[0]) {
    const accountName = data?.accounts?.find(account => account.id === entry?.accountId)?.name;
    lastImport.textContent = lastImportText(entry, accountName);
  }

  function updatePeriods(key) {
    const available = periods();
    const chosen = available.find(period => period.key === key) || available.find(period => period.active) || available[0];
    if (!chosen) return;
    selectedKey = chosen.key;
    periodPicker.replaceChildren(...available.map(period => new Option(period.label, String(period.key), false, period.key === selectedKey)));
  }

  function selectedPeriod() { return periods().find(period => period.key === selectedKey); }

  async function api(route = '', body) {
    const period = selectedPeriod();
    const suffix = body === undefined ? `?cycleStart=${encodeURIComponent(period.cycleStart)}&offset=${offset}&all=${Number(allDates.checked)}` : '';
    const response = await fetch('/api/transactions' + route + suffix, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json', 'X-Transaction-Identity': identity }, body: JSON.stringify(body) }),
    });
    let result;
    try { result = await response.json(); } catch { throw new Error('Sign in again to manage transactions.'); }
    if (!response.ok) {
      const error = new Error(result.error || 'Could not load transactions.');
      error.session = [401, 403, 409].includes(response.status);
      throw error;
    }
    return result;
  }

  function renderSummary() {
    const budget = allowanceBudget(identity, selectedKey, data.summary);
    const metrics = [['Allowance spent', money(data.summary.spentOre)]];
    if (budget != null) metrics.push(['Allowance budget', money(budget)], ['Allowance remaining', money(budget - data.summary.spentOre)]);
    find('transaction-summary').replaceChildren(...metrics.map(([label, amount]) => {
      const card = element('div', undefined, 'metric');
      card.append(element('div', label, 'metric-label'), element('div', amount, 'metric-value'));
      return card;
    }));
  }

  function renderRows() {
    if (!data) return;
    const names = new Map(data.accounts.map(account => [account.id, account.name]));
    const query = search.value.trim().toLowerCase();
    const unallocatedCount = data.transactions.filter(isUnallocated).length;
    find('transaction-unallocated-count').textContent = unallocatedCount ? `${unallocatedCount} unallocated transaction${unallocatedCount === 1 ? '' : 's'} on this page. Currently counted toward personal allowance.` : 'No unallocated transactions on this page.';
    const rows = data.transactions.filter(row => (!filter.value || (filter.value === 'unallocated' ? isUnallocated(row) : row.budgetCategory === filter.value)) &&
      (!query || `${row.description} ${names.get(row.accountId) || ''}`.toLowerCase().includes(query)));
    const entries = rows.map(row => {
      const unallocated = isUnallocated(row);
      const line = element('div', undefined, 'transaction-row' + (unallocated ? ' is-unallocated' : ''));
      const date = element('div', row.bookedOn, 'transaction-date');
      date.append(element('small', names.get(row.accountId) || 'Bank account'));
      const description = element('div', row.description, 'transaction-description');
      const amount = element('strong', money(-row.amountOre), 'transaction-amount');
      const classification = element('div', undefined, 'transaction-category');
      const choose = element('select');
      choose.setAttribute('aria-label', 'Budget for ' + row.description);
      options(choose, 'Automatic');
      choose.options[0].textContent = row.categorySource === 'manual' ? 'Automatic (remove override)' : (unallocated ? 'Default · ' : 'Automatic · ') + (categories[row.budgetCategory] || 'Personal allowance');
      choose.value = row.categorySource === 'manual' ? row.budgetCategory : '';
      choose.addEventListener('change', () => save('/transactions/category', {
        accountId: row.accountId, sourceId: row.sourceId, category: choose.value || null,
      }));
      classification.append(choose);
      if (unallocated) classification.append(element('small', 'Unallocated', 'transaction-unallocated-tag'));
      const remove = element('button', 'Remove', 'btn-secondary transaction-remove');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        if (confirm('Remove this transaction from the ledger and budget totals?')) save('/transactions/remove', { accountId: row.accountId, sourceId: row.sourceId });
      });
      line.append(date, description, amount, classification, remove);
      return line;
    });
    find('transaction-list').replaceChildren(...(entries.length ? entries : [element('p', 'No matching transactions on this page.', 'simple-banner')]));
    find('transaction-prev').disabled = offset === 0;
    find('transaction-next').disabled = data.transactions.length < pageSize;
  }

  function renderRules(id, rules, route) {
    find(id).replaceChildren(...rules.map(rule => {
      const row = element('div', undefined, 'transaction-rule-row');
      const description = route === '/category-rules' ? categories[rule.category] : rule.include ? 'Include in allowance' : 'Exclude from allowance';
      const remove = element('button', 'Remove', 'btn-secondary');
      remove.type = 'button';
      remove.addEventListener('click', () => save(route, { pattern: rule.pattern, remove: true }));
      row.append(element('span', `${rule.pattern} · ${description}`), remove);
      return row;
    }));
  }

  function render() {
    find('transaction-identity').textContent = identity === 'brad' ? 'Brad’s transactions' : 'Lotta’s transactions';
    const accountSelect = formImport.elements.accountId;
    const previous = accountSelect.value;
    accountSelect.replaceChildren(...data.accounts.map(account => new Option(account.name, account.id)));
    if (data.accounts.some(account => account.id === previous)) accountSelect.value = previous;
    formImport.querySelector('button').disabled = !data.accounts.length;
    renderSummary();
    renderRows();
    renderRules('transaction-rules', data.categoryRules || [], '/category-rules');
    renderRules('transaction-legacy-rules', data.rules || [], '/rules');
    const names = new Map(data.accounts.map(account => [account.id, account.name]));
    renderLatestImport();
    find('transaction-imports').replaceChildren(...data.imports.map(entry => element('p',
      `${new Date(entry.importedAt).toLocaleString()} · ${names.get(entry.accountId) || 'Account'} · ${entry.inserted} of ${entry.submitted} imported`, 'simple-banner')));
    privatePanel.hidden = false;
  }

  async function refresh(message = '') {
    if (!active || document.hidden || !selectedPeriod()) return;
    const revision = ++generation;
    try {
      const result = await api();
      if (revision !== generation || !active) return;
      if (!['brad','lotta'].includes(result.identity)) throw new Error('Could not verify your account.');
      if (identity && identity !== result.identity) {
        clearPrivate();
        offset = 0;
        allDates.checked = false;
        await refresh();
        return;
      }
      identity = result.identity;
      data = result;
      render();
      status.textContent = message;
    } catch (error) {
      if (revision !== generation) return;
      clearPrivate();
      status.textContent = error.message || 'Transactions temporarily unavailable.';
    }
  }

  async function save(route, body) {
    if (busy || !identity || !active) return;
    busy = true;
    const revision = ++generation;
    const importing = route === '/imports';
    status.textContent = importing ? '' : 'Saving…';
    if (importing) showImportNotice('Importing and checking for duplicates…', 'progress');
    privatePanel.querySelectorAll('button,select').forEach(control => { control.disabled = true; });
    try {
      const payload = typeof body === 'function' ? await body() : body;
      if (revision !== generation || !active) return;
      const result = await api(route, payload);
      if (revision !== generation || !active) return;
      if (importing) {
        formImport.elements.file.value = '';
        offset = 0;
        showImportNotice(importConfirmation(result), 'success');
        if (result.importedAt) renderLatestImport({ importedAt: result.importedAt, accountId: result.accountId || payload.accountId, inserted: result.imported, submitted: result.submitted });
      }
      if (route === '/accounts') formAccount.reset();
      if (route === '/category-rules') formRule.reset();
      let message = importing ? '' : 'Saved.';
      try { await onChanged(selectedKey); } catch {
        message = 'Saved. Budget totals will refresh automatically.';
      }
      if (revision === generation) await refresh(message);
    } catch (error) {
      if (revision !== generation) return;
      if (error.session) clearPrivate();
      const message = error.message || 'Could not save.';
      if (importing && !error.session) showImportNotice(message, 'error');
      await refresh(importing && !error.session ? '' : message);
    } finally {
      busy = false;
      if (active && data) {
        privatePanel.querySelectorAll('button,select').forEach(control => { control.disabled = false; });
        find('transaction-prev').disabled = offset === 0;
        find('transaction-next').disabled = data.transactions.length < pageSize;
        formImport.querySelector('button').disabled = !data.accounts.length;
      }
    }
  }

  formAccount.addEventListener('submit', event => { event.preventDefault(); save('/accounts', { name: formAccount.elements.name.value }); });
  formRule.addEventListener('submit', event => { event.preventDefault(); save('/category-rules', { pattern: formRule.elements.pattern.value, category: formRule.elements.category.value }); });
  formImport.addEventListener('submit', event => {
    event.preventDefault();
    save('/imports', async () => {
      const file = formImport.elements.file.files[0];
      const accountId = formImport.elements.accountId.value;
      if (!file || file.size > 1_000_000) throw new Error('Select a CSV or JSON file smaller than 1 MB.');
      if (/\.json$/i.test(file.name)) return { accountId, transactions: JSON.parse(await file.text()) };
      if (!/\.(csv|tsv)$/i.test(file.name)) throw new Error('Select a CSV, TSV or JSON file.');
      const bytes = await file.arrayBuffer();
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
      return { accountId, transactions: await parseAllowanceCsv(text) };
    });
  });
  periodPicker.addEventListener('change', () => { selectedKey = Number(periodPicker.value); offset = 0; refresh(); });
  allDates.addEventListener('change', () => { offset = 0; refresh(); });
  search.addEventListener('input', renderRows);
  filter.addEventListener('change', renderRows);
  find('transaction-prev').addEventListener('click', () => { if (!busy) { offset = Math.max(0, offset - pageSize); refresh(); } });
  find('transaction-next').addEventListener('click', () => { if (!busy) { offset += pageSize; refresh(); } });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { generation++; clearPrivate(); }
    else if (active) refresh();
  });
  window.addEventListener('focus', () => { if (active && !busy) refresh(); });
  window.addEventListener('pagehide', () => { generation++; clearPrivate(); });
  window.addEventListener('pageshow', () => { if (active) refresh(); });

  return {
    open(key) {
      active = true;
      offset = 0;
      allDates.checked = false;
      filter.value = '';
      search.value = '';
      updatePeriods(key);
      status.textContent = 'Loading transactions…';
      refresh();
    },
    close() { active = false; generation++; clearPrivate(); },
  };
}
