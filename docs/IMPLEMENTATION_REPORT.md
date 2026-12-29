# Technical implementation report

Research date: 26 December 2026. "Verified" means read on the source's own page that day. Anything else is labelled as an assumption or as unverified.

## 1. Summary

The platform is buildable within an MVP scope. The software is not the main risk. Two commercial questions are:

1. **Price data.** No official public price API from Tesco or Sainsbury's was found, and no third-party provider reviewed shows that the retailers authorised its data. The best-documented provider, BasketScout's own API, forbids using it to build a competitor.
2. **Automatic basket filling at Tesco.** Tesco's terms (effective 16 October 2026) limit third-party automated tools to browsing and reading. Adding to basket is not on the permitted list.

Neither stops development. Both need a decision by the client before launch. The design isolates each one behind a single interface, so either answer is a small change.

## 2. The job

Source: Upwork post "UK Grocery Comparison Platform", fixed price $4,500, client in Leeds, 50+ proposals (verified).

Features asked for: product search, baskets, product matching, price comparison, basket comparison, basket optimisation with splitting, accounts with saved baskets, and an extension that populates the retailer's basket for the user to review and complete.

Points in the post that shape the design:

- The client expects a **third-party data provider to be investigated and integrated**, not a scraper built from scratch.
- The client will **own hosting, GitHub and accounts**. The deliverable must therefore be portable, not tied to a developer's accounts.
- Launch with two supermarkets, unnamed. **Assumption: Tesco and Sainsbury's.** The client must confirm.
- Proposals must state timeline, cost, approach and technical challenges. Sections 6 to 10 supply that.

## 3. BasketScout

Verified from its public pages:

| Area | What it does |
|---|---|
| Coverage | Tesco, Sainsbury's, Asda, Morrisons, Ocado, Waitrose, Iceland, Aldi, M&S, B&M |
| Freshness | Every price re-checked at least daily, with a "last checked" time |
| Comparison | One product across stores, plus own-label groups treated as equivalents |
| Prices | Shelf, loyalty (Clubcard, Nectar, More Card) and offer prices. Users can switch off cards they lack |
| List result | "Cheapest single store" and "cheapest split", taking minimum spend into account |
| Transfer | Chrome/Firefox extension, or a manual item-by-item link flow |
| Revenue | Adverts, affiliate links, Premium 30-day passes, paid data API |

Ideas worth matching: loyalty prices kept separate, minimum spend included, visible freshness, a manual fallback.
Ideas to improve on: say plainly when a "cheapest" result is incomplete, and show delivery cost inside the total rather than as a caveat.

We use none of its branding, copy, code or data.

## 4. Data providers

| Provider | Stores | Current prices / update | Barcode | Images | Cost | Commercial use |
|---|---|---|---|---|---|---|
| BasketScout API | 10 grocers | Yes, daily or better | Yes | No | £29 to £125 a month | **Ruled out.** API Terms s.6 bars building "a competing price-comparison database or API" |
| Yappman Data weekly files | Sainsbury's, Asda, Aldi (**not Tesco**) | Weekly | Where published | Not stated | From £6,000 a year, £600 one-month pilot, ex VAT | Licensed by written quote. Display rights to confirm |
| Yappman daily basket | Tesco, Sainsbury's, Asda, Aldi | Daily, 212 items | Not confirmed | Not stated | Free | CC BY 4.0 claimed by publisher. Too small for launch |
| Apify `griffie/uk-supermarket-prices` | 7 including Tesco and Sainsbury's | On demand | Where published | URL | From $0.80 per 1,000 products | Marketed for comparison apps, but it is a scraper. No retailer authorisation shown |
| RapidAPI `highbrowfame` | Tesco, Sainsbury's, Asda, Morrisons and others | On demand | Sainsbury's only | URL | Free to $99.99 a month | Not affiliated with retailers. Tesco data comes from Google Shopping with no barcode or stock |
| Open Food Facts | Product facts, no usable price feed | Community | Yes | Yes, separate licence | Free | ODbL share-alike: merging can oblige us to open our database. Not used |
| Affiliate feeds (Awin) | Tesco and Ocado programmes; a directory lists both as closed | Unknown | Unknown | Unknown | Commission | Not verified. Client should ask Awin |
| NielsenIQ Brandbank, Assosia, Trolley | Not verified | | | | By quote | Worth a sales enquiry |

### Tesco and Sainsbury's own terms

- **Tesco** (general terms, sections 17 and 18, verified): bars systematic scraping, and bars creating or maintaining a separate product, price or availability dataset from Tesco content. This is written about agents, but separate wording limits all site content to personal, non-commercial use.
- **Sainsbury's** (online terms, verified by keyword search of the page): the site may be viewed and downloaded for personal use only. No specific clause on automation was found, which is not the same as permission.

### Recommendation

1. Ask BasketScout for written consent. It is cheap, documented and covers everything, though a refusal is likely.
2. In parallel, get quotes from Yappman, Brandbank and Assosia. If Yappman is the choice, **Sainsbury's and Asda** become the natural launch pair.
3. Treat scraper-backed APIs as suitable for a private prototype at most, and only after the client has taken legal advice.

Whichever is chosen connects through the feed adapter described in [ARCHITECTURE.md](../ARCHITECTURE.md). No provider account exists yet, so **no live integration is claimed**.

## 5. Delivery rules used by the optimiser

| Rule | Tesco | Sainsbury's | Status |
|---|---|---|---|
| Hard minimum order | None found | £25 | Sainsbury's verified |
| Small-basket threshold | £50 | £50 | Verified (Tesco via its help page search extract) |
| Charge below threshold | £5 added to the slot price | Delivery fee of up to £7.50 | As above |
| Slot price | Varies | Varies above £50 | **Not published as one figure** |

Slot prices vary by slot, so they are configurable and shown to users as estimates.

## 6. Technology stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript throughout | Matching, pricing and optimisation code is shared by API, web and extension |
| Web | Next.js, React, Tailwind | As preferred in the brief |
| API | NestJS at first, moved to FastAPI (Python) in December 2026 at the owner's request | See ARCHITECTURE.md |
| Database | PostgreSQL | Plain SQL migrations |
| Local database | PGlite (Postgres compiled to WebAssembly) | Runs real Postgres SQL without Docker or an installation |
| Extension | Manifest V3, TypeScript | As required |
| Redis | **Left out** | One API instance and small data. Add it when there is a second instance |

## 7. MVP

**In:** catalogue, two store adapters, matching with a review queue, comparison, lists, optimiser, accounts, admin, assisted-transfer extension.

**Out, for later:** live provider contract, automatic add-to-basket, price alerts, mobile apps, payments, mix-and-match offers across different products.

## 8. Requirements I am challenging

- **"Automatically populate the basket."** At Tesco this is outside what its terms permit. The extension opens each product in turn, shows the quantity, and the shopper presses the store's own Add button. It then records what was added or failed. Automatic mode should be built per store, after written permission.
- **"Cheapest."** The product only says "cheapest" when every item is priced, prices are fresh, and the search was completed. Otherwise it says what is missing.
- **$4,500 for everything.** Fair for the MVP above. It does not stretch to data licensing, legal advice, or ongoing repair of store automation.

## 9. Risks

| Risk | Likelihood | Impact | Response |
|---|---|---|---|
| No affordable, licensed data source | High | Blocks launch | Start provider talks first. Adapter keeps the choice open |
| Retailer objects to extension | Medium | Lose transfer feature | Assisted mode, no hidden automation, no checkout access |
| Wrong product match | Medium | Wrong savings | Barcode first, brand rules, thresholds, human review |
| Out-of-date prices | Medium | Misleading claims | Timestamp on every price, stale prices excluded |
| Regional price differences | High | Small errors | State that prices are national estimates |
| Consumer and advertising law | Medium | Complaints | No unproven "cheapest" claims. Legal review before launch |

## 10. Time and cost

**Build:** the MVP code is built in this working session. What sets the launch date is outside the code: the data contract, client hosting accounts, and Chrome Web Store review. None has a date I can verify.

**Running costs:**

| Item | Cost | Status |
|---|---|---|
| Price data | £29 a month (if consent given) to £6,000+ a year | Verified list prices |
| Hosting, database, email, domain | Get current quotes for the client's chosen host | Not researched |
| Chrome Web Store developer registration | One-off $5 | From general knowledge, confirm |
| Legal review of data and extension | By quote | Not researched |

## Sources

- [Upwork job](https://www.upwork.com/jobs/~022135816893838495224)
- [BasketScout guide](https://www.basketscout.co.uk/guides/how-basketscout-works), [Data & API](https://www.basketscout.co.uk/data), [API terms](https://www.basketscout.co.uk/api-terms)
- [Tesco terms](https://www.tesco.com/shop/zone/general-terms-and-conditions), [Tesco minimum order](https://www.tesco.com/help/pages/online-grocery-faqs/delivery-and-collection-basics/minimum-order-value)
- [Sainsbury's online terms](https://help.sainsburys.co.uk/help/terms-and-conditions/terms-conditions)
- [Yappman Data](https://data.yappman.com/), [Apify griffie actor](https://apify.com/griffie/uk-supermarket-prices), [RapidAPI examples](https://github.com/projectworks007/uk-supermarket-prices-api)
- [Open Food Facts reuse conditions](https://support.openfoodfacts.org/help/en-gb/12-api-data-reuse/94-are-there-conditions-to-use-the-api)
- [Tesco affiliate directory listing](https://affi.io/m/tesco), [Ocado affiliate programme](https://www.ocado.com/content/ocado-affiliate-programme-39129)
