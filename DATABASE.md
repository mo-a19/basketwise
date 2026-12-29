# Database

PostgreSQL in production, and PGlite (PostgreSQL compiled to WebAssembly) for development. Both use the same migrations. The tables are defined in [apps/api-py/migrations](apps/api-py/migrations).

All money is whole pence. All times are stored with a time zone.

## Tables

| Table | Purpose |
|---|---|
| `users` | Accounts, role, confirmed-email time, loyalty cards held |
| `sessions`, `auth_tokens`, `extension_sessions` | Sign-ins, one-time links and codes, extension connections. Only hashes of tokens are stored |
| `supermarkets` | Name, loyalty scheme, delivery rules, whether shoppers see it |
| `categories` | Aisles |
| `products` | Canonical products. This is what a shopper adds to a list |
| `supermarket_products` | One item as one supermarket sells it: current price, availability, link, last-checked time, source |
| `price_history` | A row for each change of price or availability |
| `promotions` | Multibuys and price offers, with a loyalty-only flag |
| `product_matches` | Links a product to a listing, with tier, confidence, reasons and review status |
| `shopping_lists`, `shopping_list_items` | Saved lists |
| `optimization_results` | Saved plans, read by the extension |
| `extension_transfers` | What was added, failed or skipped |
| `integration_runs`, `integration_logs` | Price updates and system events |

## Rules the database enforces

- One listing per supermarket and external id, and at most one listing per supermarket for each product.
- Barcodes are unique across `products`.
- Prices are above zero. Quantities are 1 to 99. Confidence is 0 to 1.
- Deleting a user deletes their sessions, lists, plans and transfers.

## Changing the schema

1. Write a new SQL file in `apps/api-py/migrations`, and add it to `meta/_journal.json`. Put `--> statement-breakpoint` between statements.
2. The API applies new migrations when it starts, or run `python -m basketwise_api migrate` first.

The record of applied migrations is in `drizzle.__drizzle_migrations`. The name comes from the earlier API's library. Both APIs use the same record, so either one can run on the same database. **Until the earlier API is removed, make no change to the tables.**

Never edit a migration that has already run in production.
