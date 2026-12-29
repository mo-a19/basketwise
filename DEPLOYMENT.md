# Deployment

The private demo was uploaded to `app.dezignexperts.com` (Hostinger) on 26 December 2026. Since 29 December 2026 it has used the Python API, which runs on Railway. The full site has not been deployed. Railway builds `Dockerfile.api`, and CI runs on GitHub. The website's `Dockerfile` and `compose.yaml` were written without Docker available, so **run them once before relying on them**.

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

Or use `Dockerfile.api` for the API and `Dockerfile` for the website.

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

The website runs on shared hosting that takes a single Node.js app, such as Hostinger Business. The Python API runs on Vercel's free Hobby plan, which is for non-commercial projects only. Visitors only see the website's address. Everything is behind one password, uses invented prices, and asks search engines not to list it. **Never use this for the public launch.**

**1. The API, on Vercel (Hobby plan)**

Import the GitHub repository as a new project.

| Setting | Value |
|---|---|
| Root directory | `apps/api-py`. Keep "Include source files outside of the Root Directory" on, because the API also uses `services/pricefeed` |
| Framework | FastAPI. It, the region and the time limit come from `apps/api-py/vercel.json` |
| Build and install commands | Leave as they are |
| `DEMO_MODE` | `true` |
| `WEB_ORIGIN` | The website's public address, starting with https |
| `DEMO_PASSWORD` | The site password, 12 characters or more |
| `API_SHARED_SECRET` | 32 random characters or more |
| `DATABASE_URL` | PostgreSQL, using a direct connection, not a pooled one. Add `?sslmode=require` if the database needs SSL |

Enter the settings before the first deployment. **The first start writes to the database it is given:** it refreshes the sample prices and sets the sample account's password. It does not change other accounts, lists or tables.

The region in `vercel.json` is `pdx1` (Oregon), next to the database. If the database moves, change it: refreshing prices takes hundreds of short queries, and a far region would run out of time.

Vercel deploys again after every push to `main`. The Hobby plan has no charges: over its limits, the project is paused. Vercel starts `basketwise_api/vercel.py`, which refreshes old prices when it starts and needs no timer.

**Railway** also has a free plan without a card: $5 of use a month, and the API stops for the rest of the month if that runs out. Create a service from the GitHub repository, leave the root directory empty, and add `RAILWAY_DOCKERFILE_PATH` = `Dockerfile.api` and `NODE_ENV` = `development` next to the settings above. Without the second, the API starts for a public launch and refuses invented prices. Then create a public domain. New accounts start with a 30-day trial. After it, choose the Free plan and deploy again. Accounts that Railway cannot verify through GitHub have limited network access and may not reach the database.

Another host that keeps Python running can use `pip install -r apps/api-py/requirements.txt` and `python -m basketwise_api` with `HOST=0.0.0.0`, and the same settings. Render's free plan was tried in December 2026 and asks for a payment card.

**2. The website, on Hostinger**

| Setting | Value |
|---|---|
| Node.js | 24 |
| Build script | `build:demo` |
| Entry file | `demo-server.mjs` |
| `DEMO_ORIGIN` | The public address, starting with https |
| `DEMO_PASSWORD` | The same as on Vercel. Any user name works |
| `API_ORIGIN` | The API's production address on Vercel, starting with https. The addresses of single deployments ask for a Vercel login |
| `API_SHARED_SECRET` | The same as on Vercel |

`COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_NUMBER` and `CONTACT_EMAIL` are optional. They fill in the footer, contact and policy pages.

Until the settings are complete, every page answers "This demo is not set up yet" and names what is missing. `build:demo` uses Webpack because Hostinger's shared servers have a glibc too old for Turbopack. Upload the source only: no `node_modules`, build output or `.env` files. If you move from the earlier version, leave `DATABASE_URL` in Hostinger's settings until you no longer need to roll back.

**Good to know**

- The API stops when nobody uses it and starts again for the next visitor. If that takes more than a few seconds, they see a waiting page that opens by itself.
- It creates a shopper account, `demo@example.com`, with the same password and a sample list.
- It sends no email, so new accounts can sign in without confirming their address (`SKIP_EMAIL_CONFIRMATION`, which production refuses). Passwords cannot be reset there.
- `TRUST_PROXY` on Hostinger is the number of proxies in front of the website, 1 unless set. If it is wrong, rate limits act on the wrong address.
- The AI list stays hidden without `ANTHROPIC_API_KEY`. It also needs the `ai` packages, which the Vercel project does not install. Each use is charged to that Anthropic account, so set a spending limit there.

Check it with `node e2e/demo-check.mjs`, with `DEMO_ORIGIN` and `DEMO_PASSWORD` set.

## Limits

- **Run one API process.** Rate limits and the lock on price updates are held in memory. A second process needs a shared store such as Redis first. Vercel may run several copies when many people visit at once, so there the limits are looser. That is acceptable only for the private demo.
- Back up PostgreSQL daily and test a restore.
- Watch for price updates marked "failed" or "partial" in Admin.

## Rolling back

Redeploy the previous version. Migrations only go forward, so keep each one compatible with the version before it.
