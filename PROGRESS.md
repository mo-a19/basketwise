# Progress: moving the API to Python

Read this first when continuing in a new chat.

## Goal

Replace `apps/api` (NestJS) with `apps/api-py` (FastAPI). Same 39 endpoints, same database, same website, same extension, same link. Nothing goes live without the owner's yes.

## Status, 28 December 2026

| Step | State |
|---|---|
| 1. Python API and its tests | Done |
| 2. Old and new API side by side | Done. They match, apart from the known differences in DEVELOPMENT_LOG.md |
| 3. Website with the new API, browser tests, demo check | Passed on Linux, and on Windows 11 on 29 December |
| 4. API on Render, from a private GitHub repository (the owner agreed) | **Started.** Needs the repository, then the database company and region |
| 5. Test Render, then the owner's yes | Not started |
| 6. Hostinger: confirm Roll back is available, upload, check the live site | Not started |
| 7. Remove `apps/api` after the owner says the live site is fine | Not started |

## Decisions by the owner

- Website on Hostinger (`demo-server.mjs`), API on Render's free plan. No payment and no card anywhere: stop and say so if something would cost money.
- Keep the current PostgreSQL. The owner will name the database company and region before step 4.
- The owner creates accounts and types all passwords and settings. Never ask for them in chat.
- No AI credit in commits or files. No design changes. No change to the database tables.

## How to run things

- See the demo: `npm run build:demo`, then `npm run try:demo`.
- Tests: TESTING.md. Hosting settings: DEPLOYMENT.md.
- On the owner's Windows computer: Smart App Control stays on. Run browser tests with `E2E_BROWSER=msedge`.

## Not checked yet

- Render itself: wake-up time, memory and speed there. Sign-in may take a second or two on its small processor.
- The live database: SSL, region, number of connections it allows.
- The number of proxies in front of Hostinger (`TRUST_PROXY`), which decides whose address the rate limits see.
- Real email, real AI replies, Docker and CI.

## Step 7 checklist

Remove `apps/api`, `apps/api-py/tests/side_by_side.py`, and in `package.json` the parts that name `@basketwise/api`. Then update README, ARCHITECTURE, DATABASE, TESTING, the CI workflow and `vitest.config.ts`.
