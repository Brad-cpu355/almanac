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
  return row.categorySource === 'default' || row.budgetCategory === 'planned' || row.needsReview === true;
}
export function ruleApplied(row) {
  return row.categorySource === 'rule' || row.categorySource === 'allowance-rule';
}

export function ruleAmountOre(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (!/^\d+([.,]\d{1,2})?$/.test(text)) throw new Error('Enter an exact amount in SEK with up to two decimals.');
  const [whole, fraction = ''] = text.replace(',', '.').split('.');
  const ore = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(ore) || ore <= 0 || ore > 1_000_000_000) throw new Error('Enter a positive exact amount.');
  return ore;
}

export function createTransactionPage({ periods, allowanceBudget, accountBudget, onChanged }) {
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
  const ruleGroup = find('transaction-rule-group');
  const ruleTargets = find('transaction-rule-targets');
  const addRuleTarget = find('transaction-rule-add-target');
  const scopePicker = find('transaction-scope');
  let scope = 'personal';
  let scopeCategories = categories;
  let active = false, identity, data, offset = 0, generation = 0, busy = false, selectedKey, ruleEdit;
  let additionalCategories = [];

  function categoryName(category, credit = false) {
    const name = scopeCategories[category] || (category === 'unallocated' ? 'Unallocated' : 'Previously allocated budget');
    return credit && category !== 'excluded' ? 'Reimburse · ' + name : name;
  }

  function updateScopeCategories() {
    const owner = scope === 'personal' ? identity : scope;
    const budget = owner && selectedKey != null ? accountBudget?.(owner, selectedKey) || data?.accountBudget : data?.accountBudget;
    scopeCategories = scope === 'personal' ? {...categories} : scope === 'joint'
      ? { groceries: categories.groceries, restaurants: categories.restaurants, fuel: categories.fuel, 'one-off': 'One-off costs', other: 'Other joint spending', excluded: categories.excluded }
      : { planned: 'Planned payment — needs matching', excluded: categories.excluded };
    if (budget) {
      const items = [...(budget.items || [])].sort((a,b)=>
        Number(b.account===owner)-Number(a.account===owner) || a.name.localeCompare(b.name));
      for (const item of items) scopeCategories[item.category] = item.name +
        (item.account !== owner && item.accountName ? ' · planned from ' + item.accountName : '') +
        (item.paid && Number.isSafeInteger(item.recordedOre) ? ' · recorded ' + money(item.recordedOre) : Number.isSafeInteger(item.plannedOre) ? ' · ' + money(item.plannedOre) : '');
    }
    const previous = filter.value;
    options(filter, 'All categories');
    filter.append(new Option('Unallocated', 'unallocated'),new Option('Rule applied','rule-applied'));
    filter.value = ['unallocated','rule-applied'].includes(previous) || Object.hasOwn(scopeCategories, previous) ? previous : '';
    updateRuleCategories(formRule.elements.category.value || undefined);
  }

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function options(select, initial, credit = false) {
    const values = Object.keys(scopeCategories).map(value => new Option(categoryName(value, credit), value));
    select.replaceChildren(...(initial ? [new Option(initial, '')] : []), ...values);
  }

  function updateRuleCategories(selected = formRule.elements.direction.value === 'credit' ? 'excluded' : Object.keys(scopeCategories)[0]) {
    options(formRule.elements.category, null, formRule.elements.direction.value === 'credit');
    if (selected?.startsWith('bill:') && !Object.hasOwn(scopeCategories,selected)) formRule.elements.category.append(new Option(categoryName(selected),selected));
    formRule.elements.category.value = Object.hasOwn(scopeCategories, selected) || selected?.startsWith('bill:') ? selected : Object.keys(scopeCategories)[0];
    renderRuleTargets();
  }

  function renderRuleTargets() {
    const primary = formRule.elements.category.value;
    const canGroup = primary.startsWith('bill:') && formRule.elements.direction.value === 'debit';
    const bills = Object.keys(scopeCategories).filter(value=>value.startsWith('bill:'));
    if (!canGroup) additionalCategories = [];
    additionalCategories = additionalCategories.filter(category=>category!==primary);
    addRuleTarget.hidden = !canGroup || additionalCategories.length >= 19 || !bills.some(category=>category!==primary && !additionalCategories.includes(category));
    ruleGroup.hidden = additionalCategories.length === 0;
    ruleTargets.replaceChildren(...additionalCategories.map((category,index)=>{
      const line = element('div',undefined,'transaction-rule-group-row');
      const label = element('label','Then allocate to');
      const select = element('select');
      select.required = true;
      const available = bills.filter(value=>value!==primary && (value===category || !additionalCategories.includes(value)));
      if (!available.includes(category)) available.push(category);
      select.replaceChildren(...available.map(value=>new Option(categoryName(value),value)));
      select.value = category;
      select.addEventListener('change',()=>{ additionalCategories[index]=select.value; renderRuleTargets(); });
      label.append(select);
      const remove = element('button','Remove expense','btn-secondary');
      remove.type = 'button';
      remove.addEventListener('click',()=>{ additionalCategories.splice(index,1); renderRuleTargets(); });
      line.append(label,remove);
      return line;
    }));
  }

  options(filter, 'All categories');
  filter.append(new Option('Unallocated', 'unallocated'),new Option('Rule applied','rule-applied'));
  updateRuleCategories();

  function clearPrivate() {
    identity = undefined;
    data = undefined;
    ruleEdit = undefined;
    additionalCategories = [];
    privatePanel.hidden = true;
    find('transaction-identity').textContent = '';
    for (const id of ['transaction-summary','transaction-list','transaction-rules','transaction-legacy-rules','transaction-imports','transaction-unallocated-count']) find(id).replaceChildren();
    for (const form of [formImport, formAccount, formRule]) form.reset();
    updateScopeCategories();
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
    const parameters = body === undefined ? `?cycleStart=${encodeURIComponent(period.cycleStart)}&offset=${offset}&all=${Number(allDates.checked)}` : '';
    const suffix = scope === 'personal' ? parameters : parameters + (parameters ? '&' : '?') + 'scope=' + scope;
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
    const budget = scope === 'personal' ? allowanceBudget(identity, selectedKey, data.summary) : (accountBudget?.(scope, selectedKey) || data.accountBudget)?.budgetOre;
    const label = scope === 'personal' ? 'allowance' : 'account';
    const metrics = Number.isSafeInteger(data.summary.grossSpentOre) && Number.isSafeInteger(data.summary.reimbursementsOre) ? [
      [`Gross ${label} spending`, money(data.summary.grossSpentOre)], ['Refunds & reimbursements', money(data.summary.reimbursementsOre)], [`Net ${label} spending`, money(data.summary.spentOre)],
    ] : [[`Net ${label} spending`, money(data.summary.spentOre)]];
    if (budget != null) metrics.push([scope === 'personal' ? 'Allowance budget' : 'Payday funding', money(budget)], [scope === 'personal' && Number.isSafeInteger(data.summary.grossSpentOre) ? 'Allowance remaining before reimbursements' : scope === 'personal' ? 'Budget remaining' : 'Funding less CSV spending', money(budget - (scope === 'personal' && Number.isSafeInteger(data.summary.grossSpentOre) ? data.summary.grossSpentOre : data.summary.spentOre))]);
    if (scope !== 'personal' && data.reconciliation) {
      metrics.push(['Matched budget payments',String(data.reconciliation.matchedCount)], ['Awaiting review',money(data.reconciliation.pendingOre)]);
    } else if (data.reconciliation) {
      metrics.push(['Matched planned expenses',money(data.reconciliation.matchedOre || 0)]);
      if (data.reconciliation.suggestedCount) metrics.push(['Possible planned matches',String(data.reconciliation.suggestedCount)]);
    }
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
    const needsReview = row => isUnallocated(row) && (scope === 'personal' || row.budgetCategory !== 'excluded');
    const unallocatedCount = data.transactions.filter(needsReview).length;
    find('transaction-unallocated-count').textContent = unallocatedCount ? `${unallocatedCount} unallocated transaction${unallocatedCount === 1 ? '' : 's'} on this page. ${scope === 'personal' ? 'Default purchases count toward allowance.' : 'Match existing payments or categorise new spending to include it in the budget without double counting.'} Default credits are excluded.` : 'No unallocated transactions on this page.';
    const rows = data.transactions.filter(row => (!filter.value || (filter.value === 'unallocated' ? needsReview(row) : filter.value === 'rule-applied' ? ruleApplied(row) : row.budgetCategory === filter.value)) &&
      (!query || `${row.description} ${names.get(row.accountId) || ''}`.toLowerCase().includes(query)));
    const entries = rows.map(row => {
      const unallocated = needsReview(row);
      const line = element('div', undefined, 'transaction-row' + (unallocated ? ' is-unallocated' : ''));
      const date = element('div', row.bookedOn, 'transaction-date');
      date.append(element('small', names.get(row.accountId) || 'Bank account'));
      const description = element('div', row.description, 'transaction-description');
      const amount = element('strong', money(-row.amountOre), 'transaction-amount');
      const credit = row.amountOre > 0;
      if (credit) amount.append(element('small', row.budgetCategory === 'excluded' ? 'Credit · excluded' : 'Reimbursement'));
      const classification = element('div', undefined, 'transaction-category');
      const choose = element('select');
      choose.setAttribute('aria-label', 'Budget for ' + row.description);
      options(choose, 'Automatic', credit);
      choose.options[0].textContent = row.categorySource === 'manual' ? 'Automatic (remove override)' : (unallocated ? 'Default · ' : 'Automatic · ') + categoryName(row.budgetCategory, credit);
      choose.value = row.categorySource === 'manual' ? row.budgetCategory : '';
      choose.addEventListener('change', () => save('/transactions/category', {
        accountId: row.accountId, sourceId: row.sourceId, category: choose.value || null,
      }));
      classification.append(choose);
      if (unallocated) classification.append(element('small', 'Unallocated · review', 'transaction-unallocated-tag'));
      if (ruleApplied(row)) {
        const detail = row.appliedRulePattern ? ' · ' + row.appliedRulePattern + (row.appliedRuleAmountOre == null ? ' · any amount' : ' · ' + money(row.appliedRuleAmountOre)) : '';
        const groupDetail = row.groupLimitReached ? ' · all rule expenses filled; review' : row.groupOutsideCycle ? ' · select pay cycle to see allocation' : row.groupPosition ? ' · expense ' + row.groupPosition + ' of ' + row.groupSize : '';
        classification.append(element('small',(row.categorySource === 'allowance-rule' ? 'Legacy rule applied' : 'Rule applied') + detail + groupDetail,'transaction-rule-applied'));
      } else if (row.categorySource === 'manual') {
        classification.append(element('small','Manual allocation' + (row.overriddenRulePattern ? ' · overrides rule ' + row.overriddenRulePattern : ''),'transaction-date'));
        if (row.overriddenRulePattern) {
          const apply = element('button','Apply existing rule','btn-secondary transaction-rule-trigger');
          apply.type = 'button';
          apply.addEventListener('click',()=>save('/transactions/category',{accountId:row.accountId,sourceId:row.sourceId,category:null}));
          classification.append(apply);
        }
      }
      if (row.reconciliationName) classification.append(element('small', row.recordedPayment ? 'Matched recorded payment' : 'Matched planned expense', 'transaction-date'));
      if (row.suggestedCategory && Object.hasOwn(scopeCategories,row.suggestedCategory)) {
        const match = element('button', 'Match ' + row.suggestedName, 'btn-secondary transaction-rule-trigger');
        match.type = 'button';
        match.addEventListener('click', () => save('/transactions/category', { accountId:row.accountId, sourceId:row.sourceId, category:row.suggestedCategory }));
        classification.append(match);
      }
      const editing = row.categorySource === 'rule' && !!row.appliedRulePattern;
      const createRule = element('button', editing ? 'Edit applied rule' : row.categorySource === 'allowance-rule' ? 'Use as category rule' : 'Use as rule', 'btn-secondary transaction-rule-trigger');
      createRule.type = 'button';
      createRule.addEventListener('click', () => {
        ruleEdit = editing ? {pattern:row.appliedRulePattern,direction:row.appliedRuleDirection,amountOre:row.appliedRuleAmountOre ?? null} : undefined;
        const group = editing && row.appliedRuleTargets ? (Array.isArray(row.appliedRuleTargets) ? row.appliedRuleTargets : JSON.parse(row.appliedRuleTargets)) : [];
        additionalCategories = group.slice(1);
        formRule.elements.pattern.value = editing ? ruleEdit.pattern : row.description.slice(0, 160);
        formRule.elements.direction.value = editing ? ruleEdit.direction : credit ? 'credit' : 'debit';
        formRule.elements.amount.value = editing ? ruleEdit.amountOre == null ? '' : (ruleEdit.amountOre/100).toFixed(2) : (Math.abs(row.amountOre) / 100).toFixed(2);
        updateRuleCategories(group[0] || row.budgetCategory);
        find('transaction-rule-panel').open = true;
        formRule.elements.pattern.focus();
      });
      if (row.amountOre !== 0) classification.append(createRule);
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
      const direction = rule.direction || 'debit';
      const targets = rule.groupTargets?.length ? rule.groupTargets.map(category=>categoryName(category)).join(' → ')+' (one each per cycle)' : categoryName(rule.category,direction==='credit');
      const description = route === '/category-rules' ? `${direction === 'credit' ? 'Credit' : 'Purchase'} · ${rule.amountOre == null ? 'Any amount' : money(rule.amountOre)} · ${targets}` : rule.include ? 'Include in allowance' : 'Exclude from allowance';
      const remove = element('button', 'Remove', 'btn-secondary');
      remove.type = 'button';
      remove.addEventListener('click', () => save(route, { pattern: rule.pattern, ...(route === '/category-rules' ? { direction, amountOre: rule.amountOre ?? null } : {}), remove: true }));
      row.append(element('span', `${rule.pattern} · ${description}`), remove);
      return row;
    }));
  }

  function render() {
    find('transaction-identity').textContent = scope === 'personal' ? (identity === 'brad' ? 'Brad’s transactions' : 'Lotta’s transactions') : (scope === 'joint' ? 'Joint account transactions' : 'Loan account transactions');
    formAccount.hidden = scope !== 'personal';
    const accountDetails = formAccount.closest?.('details');
    if (accountDetails) accountDetails.hidden = scope !== 'personal';
    updateScopeCategories();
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
      if (route === '/category-rules') { ruleEdit = undefined; additionalCategories = []; formRule.reset(); updateRuleCategories(); }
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
  formRule.elements.direction.addEventListener('change', () => updateRuleCategories());
  formRule.elements.category.addEventListener('change',renderRuleTargets);
  addRuleTarget.addEventListener('click',()=>{
    try {
      if (ruleAmountOre(formRule.elements.amount.value) == null) throw new Error('Enter an exact purchase amount to allocate identical payments.');
      const primary = formRule.elements.category.value;
      const next = Object.keys(scopeCategories).find(category=>category.startsWith('bill:') && category!==primary && !additionalCategories.includes(category));
      if (next) {additionalCategories.push(next); renderRuleTargets();}
      status.textContent = '';
    } catch (error) {
      status.textContent=error.message;
      formRule.elements.amount.focus();
    }
  });
  formRule.addEventListener('submit', event => {
    event.preventDefault();
    save('/category-rules', () => ({ pattern: formRule.elements.pattern.value, category: formRule.elements.category.value,
      direction: formRule.elements.direction.value, amountOre: ruleAmountOre(formRule.elements.amount.value), additionalCategories:[...additionalCategories], ...(ruleEdit ? {previous:ruleEdit} : {}) }));
  });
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
  scopePicker?.addEventListener('change', () => {
    if (busy) { scopePicker.value = scope; return; }
    generation++;
    clearPrivate();
    scope = scopePicker.value;
    offset = 0;
    allDates.checked = false;
    filter.value = '';
    search.value = '';
    updateScopeCategories();
    status.textContent = 'Loading transactions…';
    refresh();
  });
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
    open(key, requestedScope = 'personal') {
      active = true;
      scope = requestedScope;
      if (scopePicker) scopePicker.value = scope;
      offset = 0;
      allDates.checked = false;
      filter.value = '';
      search.value = '';
      updatePeriods(key);
      updateScopeCategories();
      status.textContent = 'Loading transactions…';
      refresh();
    },
    close() { active = false; generation++; clearPrivate(); },
  };
}
