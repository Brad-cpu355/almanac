# Personal allowance

Almanac verifies the signed Cloudflare Access application JWT against the issuer and audience already configured for each Worker. Personal allowance has its own two-person allowlist. The planner, the existing Almanac bills binding and the Vault preview allowlist keep their current behavior. In development, Lotta can use the allowance page directly at /personal-allowance.html without gaining access to the rest of the preview.

Before releasing either Worker, allow both identities through its Cloudflare Access application and configure ALLOWANCE_BRAD_EMAIL and ALLOWANCE_LOTTA_EMAIL as Worker secrets using their exact Access login emails. The application rejects access if either mapping is missing or they are identical. These settings map to permanent data owners. For a login email change, verify the replacement belongs to the same person before updating the secret.

Apply the idempotent additive schema to each environment's own database before deploying the Worker with the corresponding Wrangler config.

```powershell
npx wrangler d1 execute almanac-preview-db --remote --config wrangler.dev.toml --file migrations/allowance/0001_personal_allowance.sql
npx wrangler d1 execute almanac-db --remote --config wrangler.toml --file migrations/allowance/0001_personal_allowance.sql
```

Exclude /api/personal-allowance and its subpaths from any Cache Everything rule. Check the summary and management page with both logins on both hosts. Check that signed-out requests and an Access identity outside the allowance allowlist cannot read the API. Confirm switching identities clears the old view, repeating an import skips existing IDs on the same account, and the household budget and bills still load normally.

The summary and default transaction list use the same pay-cycle records from the 25th through the 24th, inclusive, in Europe/Stockholm. The total is in SEK. Credits are excluded by default. A credit assigned to a spending category manually or by an explicit credit rule is treated as a reimbursement to that category. Gross spending, reimbursements and net spending are reported separately. Amount-specific rules take precedence over general merchant rules, after manual classifications. The management page can also show past and excluded transactions, marked when they fall outside the allowance total. Removing a transaction takes it out of both views and the calculation. Its import key is retained so it cannot reappear on a later import. Set the monthly allowance in the Financial Planner. Import CSV or JSON debit and credit transactions. A stable bank transaction ID per account gives the most reliable duplicate detection. For CSV without an ID, the importer matches date, description, amount and the occurrence of identical rows within the file.

Run locally with Node's built-in SQLite support.

```powershell
node --test test/personal-allowance.test.mjs
```

## Lotta’s production entry point

Use https://almanac-allowance.brad11man.workers.dev/personal-allowance. This Worker uses the same production allowance records, accepts only the dedicated Access application audience and the verified Lotta identity, and serves the allowance and personal transaction APIs and their page assets. Brad continues to use the main Almanac hostname. The main Almanac Access policy remains shared with its existing applications.

Lotta can import, review and categorise her own transactions at https://almanac-allowance.brad11man.workers.dev/transactions using the same dedicated sign-in. The dedicated transaction API verifies that identity and reuses the existing ledger, classification rules and duplicate detection. Household budget totals are shared through the private planner binding; individual transaction records remain owner-scoped.

Deploy this entry point with `wrangler.allowance.toml`. Configure its dedicated Cloudflare Access application to include only Lotta’s verified email. Set `VAULT_ACCESS_AUDIENCE` to that application’s audience and configure both allowance identity secrets as above. The Worker denies financial API access until its configuration is complete.
