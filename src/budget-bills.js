function response(data, status) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function handleBudgetBills(request, env, ctx) {
  if (request.method !== "GET") return response({ error: "Method not allowed" }, 405);
  const owner = env.BUDGET_BILLS_OWNER_EMAIL?.trim().toLowerCase();
  if (!owner || !env.BUDGET_BILLS || !ctx?.access) return response(null, 404);

  let identity;
  try {
    identity = await ctx.access.getIdentity();
  } catch {
    return response(null, 404);
  }
  if (identity?.email?.toLowerCase() !== owner) return response(null, 404);

  try {
    return response({ bills: await env.BUDGET_BILLS.unpaidBills() }, 200);
  } catch {
    return response({ error: "Bills are temporarily unavailable." }, 503);
  }
}
