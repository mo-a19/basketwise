# Architecture

## Shape

One repository. The TypeScript parts use npm workspaces.

```
packages/core       Pure logic in TypeScript, used by the website. No I/O.
apps/api-py         FastAPI REST API in Python: database, store adapters, sync, and its own copy of the pure logic
apps/api            The earlier NestJS API. Kept until the new one is live, then removed
apps/web            Next.js site: shopper pages, dashboard, admin
apps/extension      Chrome Manifest V3 extension
services/pricefeed  Python tool: cleans raw price files and matches products across shops
```

```
Browser --> Next.js --(/api/* proxied)--> FastAPI --> PostgreSQL
Extension --------------------------------^  ^
                                             |
  raw shop files --> pricefeed --> feed --> store adapter
```

The web app proxies `/api/*`, so the session cookie is first-party and there is no cross-origin set-up for the site. The extension calls the API with its own limited token.

## The private demo

Two hosts, one address. `demo-server.mjs` runs on the public host. It checks the site password, serves Next.js, and passes `/api/*` on to the Python API on a free host.

- **Only the website may use the API.** Both hold `API_SHARED_SECRET`. The API answers 403 without it, except for `GET /api/health`, which says only `ok`.
- **The visitor's address** travels in its own header, trusted only together with the secret. `demo-server.mjs` replaces anything a visitor sends under that name.
- **The site password stays on the public host.** `/api/extension/*` skips it, because those routes use their own token.
- **Sleep.** The free host stops the API after 15 quiet minutes. Until it answers, pages show "Starting the demo, please wait" and reload by themselves. Actions such as sign-in get the code `starting`, and the browser sends them again. That is safe, because `starting` means the request did not reach the API. If a connection breaks during a change, the visitor is told to check instead.
- **Prices** are refreshed when the API wakes if they are 12 hours old, before it accepts visitors.

## Decisions

1. **Core logic is pure.** Matching and optimisation take data in and return data out, so they can be tested exhaustively without a database.
2. **Money is integer pence.** No floating-point prices anywhere.
3. **Listings are separate from products.** A listing is one store's item. A product is our canonical item. A match row joins them with a tier, a confidence and a review status.
4. **Adapters do not know about the database.** Each implements `StoreAdapter` and yields normalised listings. The sync service does all writing.
5. **Demo data cannot reach production.** Every listing records its source. The API refuses to start in production with the demo adapter on, and the site shows a banner whenever demo prices are used.
6. **No Redis, queue or microservices.** One API process is enough for the MVP. Rate limits are held in memory, so moving to several instances needs a shared store first.
7. **PGlite locally, PostgreSQL in production.** Same migrations and same SQL. `DATABASE_URL` selects PostgreSQL.
8. **The core logic exists twice**, in TypeScript for the website and in Python for the API. `apps/api-py/tests/test_parity.py` runs both on the same input and fails if any answer differs. Change them together.
9. **pg8000 is the database driver.** It is pure Python, so it also runs on Windows computers that block unknown native files.

## Matching

Rules run in this order:

1. Same valid barcode: **exact**, unless pack sizes clearly conflict, in which case it goes to review.
2. Different known sizes: never exact or equivalent.
3. Same brand, same size, very similar name: **exact**, or review if less certain.
4. Both own-label, same size, similar name: **equivalent**.
5. Different brands: at most **similar**. Never treated as identical.
6. Conflicting attributes (skimmed and whole, salted and unsalted, and so on): never above **similar**.

Only accepted exact and equivalent matches feed price comparison and baskets. "Similar" is never substituted automatically.

## Optimiser

Inputs: list lines, each store's options, offers, loyalty cards held, and delivery rules.

- Each line is bought entirely from one store.
- Per-store total: goods after offers, plus delivery, plus any small-basket charge. A hard minimum makes that store's order invalid.
- Every set of stores up to the user's limit is searched with branch and bound. The lower bound is the cheapest remaining price per line plus unavoidable fees, so pruning never drops the best answer.
- If the search hits its step limit, the result is returned with `provenOptimal: false` and the site does not call it the cheapest.
- Missing or stale items are listed, and an incomplete basket is never ranked against a complete one.

Known limit: offers that mix different products ("any 3 for £5 across the range") are not applied, so the real till price can be lower.

## Security

- Passwords: scrypt with per-user salt. Session, reset, verification and extension tokens are random and stored only as hashes.
- Session cookie: HttpOnly, SameSite=Lax, Secure in production. State-changing cookie requests must come from an allowed origin.
- Admin routes check the role on the server. Lists are always queried with the owner's id.
- Rate limits: a global limit and a tighter one for auth.
- The extension has no access to checkout or payment pages' contents beyond showing its panel on product pages.
