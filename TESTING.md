# Testing

| Suite | Command | Covers |
|---|---|---|
| Core, 55 tests | `npm run test:core` | Sizes, barcodes, matching, offers, optimiser. 400 random baskets are checked against a brute-force answer |
| Python API, 144 tests | `npm run test:api-py` | Everything in the next row, the core logic, security, and the same answers as the TypeScript core |
| Private demo | `npm run build:demo` then `npm run test:demo` | `demo-server.mjs` with an API that falls asleep: password, secret, visitor address, waiting page, sign-in while asleep. Includes `demo-check.mjs` |
| Earlier API, 60 tests | `npm run test:api` | Accounts, permissions, price updates, matching, lists, comparison, extension, admin, AI list with stand-in replies, files from the Python cleaner |
| Extension, 6 tests | `npm run test:extension` | Steps, link safety, private pages |
| Price file cleaner, 28 tests | `npm run test:python` | Names, sizes, prices, barcodes, offers, matching, broken files |
| End to end, 9 journeys | `npm run build` then `npm run test:e2e` | The built site, API and extension in Chromium, at desktop and phone width |
| Types | `npm run typecheck` | All packages |

**Old and new API side by side:** `python tests/side_by_side.py postgres://...` in `apps/api-py` starts both on test databases and compares about 3,000 answers and the stored tables. It goes away with the old API.

API tests use an in-memory database. To run them on a real server, set `TEST_DATABASE_URL` to an account that may create databases. Each test makes its own and removes it.

The end-to-end test needs ports 3000 and 4000 free (`test:demo` needs 3100, 4110 and 4111), and saves screenshots in `e2e/output`. It intercepts every https request, so no supermarket is contacted. If Windows refuses to start Playwright's browser, set `E2E_BROWSER=msedge` to use the installed Edge. Both use a database in memory, or an empty one named in `E2E_DATABASE_URL`.

## Results of the move to Python, 28 December 2026

On Linux, in Chromium. **Not yet repeated on the free host.** Repeated on Windows 11 the next day: see below.

- Python API: 138 of 138, on the in-memory database and on PostgreSQL 16. On Python 3.14: 125 passed, and the AI list tests were skipped because that package was not installed there.
- Old and new API side by side: no difference in 3,014 answers, apart from the ones listed in the development log.
- End to end with the Python API: 9 of 9, on both databases.
- Private demo with a sleeping API: passed on both databases.
- Memory: 56 MB at rest, 188 MB at most with 20 people signing in at once. The free host is said to allow 512 MB.

### Repeated on Windows 11, 29 December 2026

With Python 3.14 and Microsoft Edge. All passed:

- Python API: 138 of 138, including the AI list tests, on the in-memory database.
- Old and new API side by side on PostgreSQL: no difference in 3,014 answers, apart from the known ones. `side_by_side.py` was adapted for this run: both APIs were given all of the Windows environment variables.
- End to end: 9 of 9. Private demo with a sleeping API: passed, on port 3120 because 3100 was in use.
- Core and extension: 61. Price file cleaner: 28. Type checks passed.

The baked beans and Weetabix photos were replaced after these runs. The site was then built again and both product cards were checked by eye.

## Results before the move, 28 December 2026

- Core, API, extension and type checks: passed (123 tests).
- Price file cleaner: 28 of 28 passed. The API then loaded its sample output with no row rejected, and paired the products the same way in all 19 cases.
- End to end: 9 of 9 passed on Windows 11, in Microsoft Edge. Playwright's own Chromium would not start on that computer.
- Private demo build on PostgreSQL 17.12: `e2e/demo-check.mjs` passed.

## Earlier results, 26 December 2026

- Core, API, extension and type checks: passed (102 tests).
- API tests on PostgreSQL 17.12: the first 34 passed (not the AI list). The built `migrate` and `sync` commands also ran there.
- End to end: 9 of 9 passed on Windows 11.
- Production start-up with demo prices: refused, as intended.
- `npm audit`, runtime packages: 0 known vulnerabilities.

## Not tested

- Any live price feed. None is contracted.
- Real AI replies. The tests use the real Claude SDK against a stand-in server with fixed answers.
- The extension on the real Tesco or Sainsbury's sites. It was tested on a blank stand-in page.
- Sending email through a real SMTP server.
- The Docker images, `compose.yaml` and the CI workflow.
- Heavy traffic, or a full-size catalogue of tens of thousands of products.
- Screen readers. Labels, focus and keyboard use were considered but not audited.
