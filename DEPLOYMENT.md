# Deployment

The private demo was uploaded to `app.dezignexperts.com` (Hostinger) on 26 December 2026. That version ran the earlier Node.js API. The full site has not been deployed. The `Dockerfile`, `compose.yaml` and CI workflow were written without Docker or GitHub available, so **run them once before relying on them**.

## Needed from the client

| Item | Why |
|---|---|
| A licensed price feed, with written permission for public comparison | The API will not start in production without it |
| Hosting for a Node.js service, a Python service and PostgreSQL 17 | Any host that runs containers, or both languages |
| A domain with HTTPS | Secure cookies |
| An SMTP account | Confirmation and reset emails |
| A Chrome Web Store developer account | To publish the extension |
| Legal review | Data use, the extension, price claims, privacy policy |

## Services

| Service | Build | Start | Public? |
|---|---|---|---|
| API | `pip install -r apps/api-py/requirements.txt` | `python -m basketwise_api` | No. Reached through the website |
| Website | `npm run build -w @basketwise/web` | `npm run start -w @basketwise/web` | Yes, port 3000 |

Or use the `api` and `web` targets in the `Dockerfile`.

**Settings.** The API's are listed in [apps/api-py/.env.example](apps/api-py/.env.example). The website has one, `API_ORIGIN`, and it is **fixed when the site is built**. Rebuild if the API's address changes.

## Going live

1. Create the database. The API creates its tables when it starts.
2. Set the API's variables with `NODE_ENV=production`. It lists anything missing and stops.
3. Set `TRUST_PROXY` to the number of proxies in front of the API: 1 for the website, plus 1 for each load balancer. If it is wrong, rate limits act on the wrong address.
4. Start the API and check `/api/health`. Build and start the website.
5. Load prices with `python -m basketwise_api sync`. Then schedule that command, or set `SYNC_INTERVAL_MINUTES`.
6. Register the address in `ADMIN_EMAILS`, confirm it, and work through Match review.
7. Build the extension for the live site and upload `apps/extension/dist` as a zip:
   `BASKETWISE_ORIGIN=https://your-domain npm run build -w @basketwise/extension`

## Private demo on two hosts

The website runs on shared hosting that takes a single Node.js app, such as Hostinger Business. The Python API runs on Render's free plan. Visitors only see the website's address. Everything is behind one password, uses invented prices, and asks search engines not to list it. **Never use this for the public launch.**

**1. The API, on Render (Web Service, free plan)**

| Setting | Value |
|---|---|
| Language | Python 3. Render may suggest Node, because the project has both. The version comes from `.python-version` |
| Root directory | Leave empty |
| Compute plan | Free |
| Build command | `pip install -r apps/api-py/requirements.txt` |
| Start command | `python -m basketwise_api` |
| Health check path | `/api/health` |
| `DEMO_MODE` | `true` |
| `HOST` | `0.0.0.0` |
| `WEB_ORIGIN` | The website's public address, starting with https |
| `DEMO_PASSWORD` | The site password, 12 characters or more |
| `API_SHARED_SECRET` | 32 random characters or more |
| `DATABASE_URL` | PostgreSQL, using a direct connection, not a pooled one. Add `?sslmode=require` if the database needs SSL |

**The first start writes to the database it is given:** it refreshes the sample prices and sets the sample account's password. It does not change other accounts, lists or tables.

Do not use Render's own free database, because it expires after 30 days. Do not add a payment method: without one, Render suspends the service at the free limits and never bills. Choose the region nearest to your database.

**2. The website, on Hostinger**

| Setting | Value |
|---|---|
| Node.js | 24 |
| Build script | `build:demo` |
| Entry file | `demo-server.mjs` |
| `DEMO_ORIGIN` | The public address, starting with https |
| `DEMO_PASSWORD` | The same as on Render. Any user name works |
| `API_ORIGIN` | The API's address on Render, starting with https |
| `API_SHARED_SECRET` | The same as on Render |

`COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_NUMBER` and `CONTACT_EMAIL` are optional. They fill in the footer, contact and policy pages.

Until the settings are complete, every page answers "This demo is not set up yet" and names what is missing. `build:demo` uses Webpack because Hostinger's shared servers have a glibc too old for Turbopack. Upload the source only: no `node_modules`, build output or `.env` files. If you move from the earlier version, leave `DATABASE_URL` in Hostinger's settings until you no longer need to roll back.

**Good to know**

- The API sleeps after 15 quiet minutes and takes about a minute to wake. Visitors see a waiting page that opens by itself.
- It creates a shopper account, `demo@example.com`, with the same password and a sample list.
- It sends no email, so new accounts can sign in without confirming their address (`SKIP_EMAIL_CONFIRMATION`, which production refuses). Passwords cannot be reset there.
- `TRUST_PROXY` on Hostinger is the number of proxies in front of the website, 1 unless set. If it is wrong, rate limits act on the wrong address.
- The AI list stays hidden without `ANTHROPIC_API_KEY` on Render. It also needs the build command `pip install -r apps/api-py/requirements.txt -e "apps/api-py[ai]"`. Each use is charged to that Anthropic account, so set a spending limit there.

Check it with `node e2e/demo-check.mjs`, with `DEMO_ORIGIN` and `DEMO_PASSWORD` set.

## Limits

- **Run one API process.** Rate limits and the lock on price updates are held in memory. A second process needs a shared store such as Redis first.
- Back up PostgreSQL daily and test a restore.
- Watch for price updates marked "failed" or "partial" in Admin.

## Rolling back

Redeploy the previous version. Migrations only go forward, so keep each one compatible with the version before it.
