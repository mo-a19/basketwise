# Progress: moving the API to Python

Read this first when continuing in a new chat.

## Goal

Replace `apps/api` (NestJS) with `apps/api-py` (FastAPI). Same 39 endpoints, same database, same website, same extension, same link. Nothing goes live without the owner's yes.

## Status, 29 December 2026

| Step | State |
|---|---|
| 1. Python API and its tests | Done |
| 2. Old and new API side by side | Done. They match, apart from the known differences in DEVELOPMENT_LOG.md |
| 3. Website with the new API, browser tests, demo check | Passed on Linux, and on Windows 11 on 29 December |
| 4. API on a free host, from the private GitHub repository (the owner agreed) | **Started.** The API runs on Railway's trial (US West) and reaches the database, but the website is not switched: Hostinger and Railway hold different values of `API_SHARED_SECRET`, so the API refused the website with 403. The live site is back on the Node.js version. Next: make both values the same, then deploy again. The trial ends about 28 January 2027; choose the Free plan then. Vercel is ready too, tested on this computer with its own installer and runtime, but its sign-in asks for a phone number. Render was dropped because its free plan asks for a card |
| 5. Test the API there, then the owner's yes | Not started |
| 6. Hostinger: confirm Roll back is available, upload, check the live site | Not started |
| 7. Remove `apps/api` after the owner says the live site is fine | Not started |

## Decisions by the owner

- Website on Hostinger (`demo-server.mjs`), API on a free host: Railway or Vercel. No payment and no card anywhere: stop and say so if something would cost money.
- Keep the current PostgreSQL: Neon, in Oregon (us-west-2).
- The owner creates accounts and types all passwords and settings. Never ask for them in chat.
- No AI credit in commits or files. No design changes. No change to the database tables.

## How to run things

- See the demo: `npm run build:demo`, then `npm run try:demo`.
- Tests: TESTING.md. Hosting settings: DEPLOYMENT.md.
- On the owner's Windows computer: Smart App Control stays on. Run browser tests with `E2E_BROWSER=msedge`.

## Not checked yet

- Railway and Vercel themselves: starting time and speed there.
- The Python API on the live database: SSL, and the number of connections it allows.
- The number of proxies in front of Hostinger (`TRUST_PROXY`), which decides whose address the rate limits see.
- Real email, real AI replies, and Docker. CI passed on GitHub on 29 December.

## Step 7 checklist

Remove `apps/api`, `apps/api-py/tests/side_by_side.py`, and in `package.json` the parts that name `@basketwise/api`. Then update README, ARCHITECTURE, DATABASE, TESTING, the CI workflow and `vitest.config.ts`.
