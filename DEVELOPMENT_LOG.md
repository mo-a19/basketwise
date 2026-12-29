# Development log

## 28 December 2026: API moved to Python

**Built:** `apps/api-py` (FastAPI) with the same 39 endpoints and the same tables, tests, a comparison of the old and new API, and a demo server that passes requests to an API on another host.

| Decision | Reason |
|---|---|
| Next.js stays | Only the API was to move. The website still runs on Node.js |
| API on a free host | The owner's current hosting runs Python only on more expensive plans |
| The page waits, and actions repeat by themselves | The free host sleeps after 15 quiet minutes |

Differences kept on purpose, where the old API was wrong: a product id in capitals now shows its prices. An id containing a slash answers 404, not 400. One feed row with a null character is skipped and no longer stops the whole update.

## 26 December 2026: first version

**Built:** research report, core library, API, website, extension, tests, deployment files and documents. Every file in the repository is new.

### Decisions

| Decision | Reason |
|---|---|
| TypeScript everywhere, NestJS for the API | One language, and pricing code shared by every part |
| No Redis | One API process is enough for now |
| PGlite in development | Real PostgreSQL behaviour with nothing to install |
| BasketScout's API not used | Its terms bar building a competing comparison service |
| Assisted extension, not automatic | Tesco's terms do not permit automated adding |
| Production refuses demo prices | Invented prices must never reach shoppers |

### Bugs found and fixed

| Bug | Fix |
|---|---|
| The extension popup failed when opened in a tab, because it was taken for a shop page | Recognise the popup by its own address. Shop pages can now send only the messages they need |
| One dropped idle PostgreSQL connection would have stopped the API | Added an error handler to the connection pool |
| Results page said no item had a price when the real cause was a minimum order, or splitting being off | Separate messages for each case |
| Admin page was 286px too wide on a phone | Tables scroll inside their own panel |
| On a phone, options pushed the answer off the screen and the menu took three rows | Options fold away. Menu rearranged |
| Small prices looked struck through | Plainer typeface at small sizes |
| `npm install` failed on Windows in a deep folder | `drizzle-kit` is run on demand, not installed |

### Outside dependencies

A price data contract, hosting, a domain, SMTP, a Chrome Web Store account and legal advice. See [DEPLOYMENT.md](DEPLOYMENT.md).
