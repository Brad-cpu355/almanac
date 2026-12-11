# Development deployment

Cloudflare Worker: `almanac-dev`.
Deployment command: `npx wrangler deploy --config wrangler.dev.toml`.
Production uses `wrangler.toml` and must remain unchanged until release approval.
Development shares the AI budget database; avoid AI processing tests until budget isolation is verified.
This documentation-only commit validates the development build trigger.
