import { allowancePath, handlePersonalAllowance, handleLottaTransactions } from "./personal-allowance.js";

const assets = new Set([
  "/personal-allowance", "/personal-allowance.html", "/personal-allowance.css",
  "/personal-allowance.js", "/allowance-csv.js",
  "/transactions", "/transactions.html", "/transactions.js", "/lotta-transactions.js", "/transactions.css",
]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === allowancePath || url.pathname.startsWith(allowancePath + "/")) {
      return handlePersonalAllowance(request, env, url, "lotta");
    }
    if (url.pathname === "/api/transactions" || url.pathname.startsWith("/api/transactions/")) return handleLottaTransactions(request, env, url);
    if (request.method === "GET" || request.method === "HEAD") {
      if (url.pathname === "/") {
        return Response.redirect(new URL("/personal-allowance", url), 302);
      }
      if (assets.has(url.pathname)) {
        const response = await env.ASSETS.fetch(request);
        const headers = new Headers(response.headers);
        headers.set("Cache-Control", "private, no-store");
        return new Response(response.body, { status: response.status, headers });
      }
    }
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  },
};
