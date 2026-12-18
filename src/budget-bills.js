import { verifiedAccessEmail } from "./budget-access.js";
import { allowancePeriod, householdSpending } from "./personal-allowance.js";

function response(data, status) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function handleBudgetBills(request, env, ctx) {
  if (request.method !== "GET") return response({ error: "Method not allowed" }, 405);
  const owner = env.BUDGET_BILLS_OWNER_EMAIL?.trim().toLowerCase();
  if (!owner || !env.BUDGET_BILLS) return response({ error: "Bills integration is not configured." }, 404);

  let email;
  const checks = new Set();
  try {
    email = (await ctx?.access?.getIdentity())?.email;
  } catch {
    // Older Access routes may only supply the signed application token.
  }
  if (!email) {
    email = await verifiedAccessEmail(request, env.BUDGET_ACCESS_ISSUER, env.BUDGET_ACCESS_AUDIENCE, result => checks.add(result));
  }
  if (!email) return response({ error: "Could not verify an Almanac Access session.", checks: [...checks] }, 404);
  if (email.trim().toLowerCase() !== owner)
    return response({ error: "Bills are only available to the planner owner." }, 404);

  try {
    const bills = await env.BUDGET_BILLS.unpaidBills();
    const current = allowancePeriod().cycleStart;
    const cycles = [...new Set(bills.map(bill=>bill.reconciliation?.cycleStart).filter(cycle=>cycle && cycle<=current))];
    const summaries = new Map(await Promise.all(cycles.map(async cycle => {
      try {
        const budgets = Object.fromEntries(await Promise.all(["joint","loan","brad","lotta"].map(async owner=>[owner,await env.BUDGET_BILLS.accountBudget(owner,cycle)])));
        return [cycle,{budgets,summary:await householdSpending(env.DB,cycle,budgets)}];
      } catch {
        return [cycle,null];
      }
    })));
    const outstanding = bills.filter(bill => {
      const match = bill.reconciliation;
      if (!match) return true;
      const reconciliation = summaries.get(match.cycleStart);
      if (!["joint","loan","brad","lotta"].some(owner=>reconciliation?.budgets?.[owner]?.items?.filter(item=>item.category===match.category).length === 1)) return true;
      const payments = ["joint","loan","brad","lotta"].map(owner=>reconciliation.summary?.bills?.[owner]?.[match.category]?.spentOre).filter(Number.isSafeInteger);
      return !payments.length || payments.reduce((total,amount)=>total+amount,0) < Math.round(bill.amount * 100);
    }).map(({reconciliation,...bill})=>bill);
    return response({ bills: outstanding }, 200);
  } catch {
    return response({ error: "Bills are temporarily unavailable." }, 503);
  }
}
