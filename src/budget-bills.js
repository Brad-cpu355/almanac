import { verifiedAccessEmail } from "./budget-access.js";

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
    return response({ bills: await env.BUDGET_BILLS.unpaidBills() }, 200);
  } catch {
    return response({ error: "Bills are temporarily unavailable." }, 503);
  }
}
