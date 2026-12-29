# Requirements and status

**Done** means built and covered by a test that passed. **Blocked** means it needs something only the client can supply.

| Area | Requirement | Status |
|---|---|---|
| Catalogue | Products with brand, size, barcode, category, price, unit price, history, availability, store link | Done |
| | Descriptions and images | Shown when present. Images come from the feed, descriptions are stored but have no editor in the admin page yet. The demo has neither |
| | Search, category browsing, sorting by price, unit price and name | Done |
| Supermarkets | Two adapters behind one interface | Done, against the documented feed format |
| | Live, authorised data | **Blocked:** no provider contract |
| | Retries, logging, failure isolation, price history | Done |
| Matching | Barcode, brand, size, name and attribute rules with a confidence score | Done |
| | Manual review queue | Done |
| | Different brands never treated as identical | Done |
| Comparison | Store prices side by side, unit prices, last-checked time, out-of-date flag | Done |
| Basket | Guest basket, kept after sign-in. Saved lists for accounts | Done |
| Optimiser | Every single store, the best split, delivery, minimum order, small-basket charge, loyalty prices, multibuys | Done |
| | Offers across different products ("any 3 for £5") | Not included, and the site says so |
| | "Cheapest" only when proven and complete | Done |
| AI | A typed list or meal becomes a basket the shopper checks first | Built and tested with stand-in replies. **Not yet tested with real AI replies:** needs an API key |
| Accounts | Register, confirm email, sign in and out, reset and change password, profile, delete account | Done |
| Admin | Price updates, delivery rules, match review, products, categories, users, logs | Done |
| Information | How it works, questions, contact, about, returns, terms, privacy, cookies, accessibility | Written. Drafts until company details are set and a solicitor has checked them |
| Extension | Connect with a code, choose a store, go through each item, record added, failed or skipped | Done, on a stand-in shop page |
| | Automatic add-to-basket | Not built. Tesco's terms do not permit it. See the report |
| | Checkout and payment stay with the shopper | Done |
| Operations | Containers, CI, environment files | Written. Containers and CI not yet run |

## Assumptions to confirm

1. The two launch supermarkets are Tesco and Sainsbury's. The job post does not name them.
2. Delivery slots are estimated at £4, because neither store publishes one figure. Administrators can change this.
3. Prices are national. Regional prices are not modelled.
4. A price older than 48 hours is out of date (`PRICE_STALE_HOURS`).
