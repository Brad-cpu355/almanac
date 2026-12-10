# Almanac

A personal planner: a chronological agenda of your events, plus a year
calendar for adding them. Static frontend in `public/`, a small JSON API
in `src/worker.js`, events stored in Cloudflare D1. Same shape as your
other tools: GitHub repo → Cloudflare Worker, deployed on every push to
`main`.

## 1. Local setup

```bash
npm install
npx wrangler login
```

## 2. Create the D1 database

```bash
npm run db:create
```

This prints a `database_id`. Paste it into `wrangler.toml`, replacing
`REPLACE_WITH_YOUR_D1_DATABASE_ID`.

Then apply the schema, both locally (for `wrangler dev`) and to the real
remote database:

```bash
npm run db:migrate:local
npm run db:migrate:remote
```

## 3. Try it locally

```bash
npm run dev
```

Opens on `http://localhost:8787` — the whole app runs against your local
D1 copy.

## 4. First deploy

```bash
npm run deploy
```

This publishes `almanac.<your-subdomain>.workers.dev`. Confirm it loads
and that adding an event survives a refresh (i.e. D1 is actually wired
up) before moving on.

## 5. Push to GitHub for auto-deploy

Create the repo, push this project, then add two repository secrets
(**Settings → Secrets and variables → Actions**):

- `CLOUDFLARE_API_TOKEN` — a token scoped to *Workers Scripts: Edit* and
  *Account: Cloudflare Workers: Edit* for your account (Cloudflare
  dashboard → My Profile → API Tokens → Create Token).
- `CLOUDFLARE_ACCOUNT_ID` — found on the right side of any Workers page
  in the Cloudflare dashboard.

From then on, every push to `main` runs `.github/workflows/deploy.yml`
and redeploys automatically — no manual `wrangler deploy` needed.

## 6. Put it behind Zero Trust Access

Same pattern as your Idea Vault and Commonplace Book — this locks the
app to just you instead of anyone with the URL:

1. Cloudflare dashboard → **Zero Trust** → **Access → Applications** →
   **Add an application** → **Self-hosted**.
2. Set the application domain to your Worker's route (the
   `workers.dev` URL, or a custom domain if you attach one under
   **Workers & Pages → almanac → Settings → Domains & Routes**).
3. Add a policy that allows only your email (one-time PIN, or your
   existing Google/GitHub login method — whatever the other two apps
   use).
4. Save. The next visit to the URL will prompt for that login before
   ever reaching the Worker.

No code changes needed for this — it's enforced at Cloudflare's edge,
in front of the Worker.

## How it's organized

```
almanac/
├── public/index.html      the entire frontend — agenda + year views, no build step
├── src/worker.js           /api/events (GET, POST, PUT, DELETE) backed by D1
├── schema.sql              the events table
├── wrangler.toml           Worker + D1 + static-assets config
└── .github/workflows/      deploy.yml — auto-deploy on push to main
```

Each event is one D1 row: `title`, `date` (`YYYY-MM-DD`), optional
`time` (`HH:MM`), `category` (personal / work / family / birthday /
other), `recurring` (repeats every year on that month/day), and
optional `notes`.

The frontend polls `/api/events` every 25 seconds and on tab focus, so
an event added on your phone shows up here shortly after — no
websockets or Durable Objects needed for something this low-traffic.
If the Worker is unreachable it falls back to the last copy it saw
(cached in `localStorage`) and flags itself as offline in the header
rather than pretending to be in sync.

### Vault development AI budget

The Vault tracks estimated OpenAI usage for Advanced and Deep Analysis across Stockholm calendar months.
Set `VAULT_MONTHLY_LIMIT_USD` in `wrangler.dev.toml` to a dollar amount with up to two decimal places. The default is $5.00. Zero disables paid answers and Standard AI still works.

Both Workers use the dedicated `almanac-ai-budget` D1 binding. The production version stores integer micro-SEK in `vault_ai_budget`. The USD version keeps that table and adds a reservation table. It converts the live legacy balance at 15 effective SEK per USD (the old 12 SEK/USD assumption with 25% VAT) and counts each USD reservation once. Historical balances are estimates based on the rates used at the time. The previous dev deploy already carried the preview database balance into the shared table using the larger monthly amount. The USD deploy assumes that step completed and skips reimporting the snapshot.

The USD Worker reserves before dispatch and settles against provider usage in the original reservation month. Missing usage or an ambiguous failure retains the hold. New estimates use Standard short-context OpenAI rates before tax and exclude Workers AI costs. OpenAI invoices may differ when usage details, including cache writes, are unavailable.

Production can continue writing SEK during the dev rollout. Each USD reservation checks the combined balance atomically, including legacy holds. An older Worker can still make a subsequent reservation under its original SEK cap. A strict shared $5 cap requires all paid writers to use the USD code and the same configured limit. For a future production cutover, switch all paid writers together or quiesce the remaining legacy writer and let its in-flight calls settle first. If rolling dev back to the old Worker, disable its paid path for the rest of the month or use a rollback build that retains USD accounting. Preserve both tables for roll-forward.
