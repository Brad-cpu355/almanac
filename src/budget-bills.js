import { verifiedAccessEmail } from "./budget-access.js";

function response(data, status) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function handleBudgetBills(request, env, ctx) {
  if (request.method !== "GET") return response({ error: "Method not allowed" }, 405);
  const owner = env.BUDGET_BILLS_OWNER_EMAIL?.trim().toLowerCase();
  if (!owner || !env.BUDGET_BILLS) return response(null, 404);

  let email;
  try {
    email = (await ctx?.access?.getIdentity())?.email;
  } catch {
    // Older Access routes may only supply the signed application token.
  }
  if (!email) {
    email = await verifiedAccessEmail(request, env.BUDGET_ACCESS_ISSUER, env.BUDGET_ACCESS_AUDIENCE);
  }
  if (email?.toLowerCase() !== owner) return response(null, 404);

  try {
    return response({ bills: await env.BUDGET_BILLS.unpaidBills() }, 200);
  } catch {
    return response({ error: "Bills are temporarily unavailable." }, 503);
  }
}
