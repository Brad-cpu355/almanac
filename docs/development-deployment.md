# Development deployment

Cloudflare Worker: `almanac-dev`.
Deployment command: `npx wrangler deploy --config wrangler.dev.toml`.
Production uses `wrangler.toml` and must remain unchanged until release approval.
Development and production intentionally share the $5 monthly Vault AI budget. Both environments draw from the same allowance.
This documentation-only commit validates the development build trigger.

Cloudflare build command: `npm run check:dev`. This runs backend syntax checks, development binding checks and a Wrangler dry-run before deployment.
