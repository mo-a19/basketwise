# API

Base path: `/api`. JSON in and out. Prices are whole pence. Ids are UUIDs, except supermarkets and categories, which use short names such as `tesco`.

**Signing in.** `POST /auth/login` sets an HttpOnly cookie. Requests that change data must come from the website's own origin. The extension uses `Authorization: Bearer <token>` and can only reach `/extension/*`.

**Errors.** `{ "error": { "code": "invalid_input", "message": "Text safe to show", "details": [] } }`

| Status | Meaning |
|---|---|
| 400 | Invalid input |
| 401 / 403 | Not signed in / not allowed |
| 404 | Not found, or belongs to someone else |
| 429 | Too many requests |
| 502 `no_answer` | Private demo only: the connection broke during a change, so check before trying again |
| 503 `starting` | Private demo only: the API is waking up. The request did not reach it, so send it again |

When `API_SHARED_SECRET` is set, every route except `/health` answers 403 to requests that did not come through the website.

General limit: 600 requests a minute per address. Sign-in, email and code routes have tighter limits.

## Public

| Method and path | Purpose |
|---|---|
| `GET /health` | `{ status: "ok" }` |
| `GET /catalogue` | Stores, categories, `demo`, `aiList` (whether the AI list is on), `staleAfterHours` |
| `GET /products?q=&category=&sort=&page=&perPage=` | Search. `sort` is `relevance`, `price`, `unit_price` or `name`. `perPage` up to 50 |
| `GET /products/:id` | One product with offers and price history |
| `POST /optimise` | Compare a basket. Nothing is saved |
| `POST /assistant/list` | `{ text }` becomes suggested items, each with up to 6 products. 404 without an AI key. 15 an hour per address, plus `AI_DAILY_LIMIT` for everyone |

```json
POST /api/optimise
{
  "items": [{ "productId": "…", "quantity": 2 }],
  "settings": { "delivery": true, "loyaltyStoreIds": ["tesco"], "allowEquivalents": true, "maxStores": 2 }
}
```

The reply's `result` holds:

| Field | Meaning |
|---|---|
| `singleStores` | For each store: plan, missing items with reasons, shortfall against its minimum order |
| `best` | The lowest-cost plan for every item that can be bought, or null |
| `uncovered` | Items no store can supply |
| `provenOptimal` | True only if every item is covered and the search completed. Say "cheapest" only when this is true |
| `savingPence` | Saving against the cheapest single store that has everything, or null |

## Accounts

| Method and path | Body |
|---|---|
| `POST /auth/register` | `email`, `name`, `password` (10 characters or more) |
| `POST /auth/verify-email` | `token` |
| `POST /auth/resend-verification`, `POST /auth/forgot-password` | `email`. The reply is the same whether or not the account exists |
| `POST /auth/reset-password` | `token`, `password` |
| `POST /auth/login`, `POST /auth/logout` | `email`, `password` / none |
| `GET /auth/me` | Current user, or `{ user: null }` |
| `PATCH /auth/me` | `name`, `loyaltyStoreIds` |
| `POST /auth/change-password` | `currentPassword`, `newPassword` |
| `DELETE /auth/me` | `password`. Deletes the account and its data |
| `POST /auth/extension-code` | None. Returns a code that works once, for 10 minutes |

## Lists (signed in)

| Method and path | Purpose |
|---|---|
| `GET /lists`, `POST /lists` | All lists / create with `name` and optional `items` |
| `GET`, `PATCH`, `DELETE /lists/:id` | Read, rename, delete |
| `PUT /lists/:id/items/:productId` | Set `quantity`. 0 removes the item |
| `POST /lists/:id/optimise` | Compare with the settings above, and save the plan for the extension |

## Extension

| Method and path | Purpose |
|---|---|
| `POST /extension/pair` | Swap a `code` for a token |
| `GET /extension/plans` | Recent plans, with product links |
| `POST /extension/transfers` | Report each item as `added`, `failed` or `skipped` |
| `DELETE /extension/session` | Disconnect |

## Admin

Needs an administrator account. Every change is logged.

| Method and path | Purpose |
|---|---|
| `GET /admin/overview` | Counts, store health, recent price updates |
| `PATCH /admin/stores/:id` | Delivery rules, `enabled` |
| `POST /admin/stores/:id/sync` | Update prices now |
| `GET /admin/matches`, `POST /admin/matches/:id/review` | Queue / `decision`: `accept` or `reject` |
| `GET /admin/products`, `PATCH /admin/products/:id` | Search / edit name, description, category |
| `PUT /admin/categories/:id` | Create or rename |
| `GET /admin/users`, `GET /admin/logs` | Read only |
