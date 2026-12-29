# Basketwise

A UK grocery comparison site. Shoppers build a list, see the total at each supermarket with offers and delivery included, and find out whether splitting the shop saves money. A Chrome extension then guides them through buying it.

"Basketwise" is a working title. It has not been checked for trademark or company-name conflicts.

> **Prices are invented.** The project runs on a demo catalogue until a licensed price feed is connected. The site shows a banner, and the API refuses to start in production with demo prices. See [the report](docs/IMPLEMENTATION_REPORT.md) for the data-licensing position.

## Run it

The website runs on Node.js (Next.js) and the API on Python (FastAPI). You need Node.js 22 or later and Python 3.11 or later. No database or Docker is needed for development.

Set up once. On Windows, use `.venv\Scripts\python` in place of `.venv/bin/python`.

```
npm install
cd apps/api-py
python -m venv .venv
cd ../..
apps/api-py/.venv/bin/python -m pip install -r apps/api-py/requirements.txt "pytest<10" "httpx<1"
```

**To see the whole demo at once**, with a database in memory that forgets everything when it stops:

```
npm run build:demo
npm run try:demo
```

**To develop:**

```
npm run dev:db      # terminal 1, the development database
npm run dev:api     # terminal 2, http://localhost:4000/api
npm run dev:web     # terminal 3, http://localhost:3000
```

- **Accounts:** new accounts must confirm their email. In development, emails are saved as files in `.data/outbox`. Open the newest one and follow its link.
- **Administrator:** copy `apps/api-py/.env.example` to `apps/api-py/.env`, set `ADMIN_EMAILS` to your address, then register with it.
- **Start again:** stop the API and the database, and delete `.data`.
- **Windows:** keep the project in a short folder such as `C:\dev\basketwise`. Long paths can break npm packages.

### Extension

```
npm run build -w @basketwise/extension
```

Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick `apps/extension/dist`. Then get a connection code from the site's Browser extension page.

### Price files

`services/pricefeed` is a Python tool that cleans raw shop price files and matches the same product across shops. The API uses parts of it too. On its own it needs no packages. See [its README](services/pricefeed/README.md).

### Photos

The photos in `apps/web/public/photos` are from [Unsplash](https://unsplash.com/license), except two: `beans.webp` is from [Pexels](https://www.pexels.com/photo/2935022/), and `wheat-biscuits.webp` is a public domain photo from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Weetabixinbowl.jpg). They illustrate a type of food, not the exact product.

## Test it

```
npm run test:api-py # the Python API
npm test            # TypeScript core, extension and the old API
npm run test:python # price file cleaner
npm run typecheck
npm run build
npm run test:e2e    # needs: npx playwright install chromium
npm run test:demo   # the private demo, after npm run build:demo
```

## Documents

| File | Contents |
|---|---|
| [PROGRESS.md](PROGRESS.md) | The move from Node.js to Python: what is done and what is next |
| [docs/IMPLEMENTATION_REPORT.md](docs/IMPLEMENTATION_REPORT.md) | Research, data providers, legal limits, risks |
| [REQUIREMENTS.md](REQUIREMENTS.md) | What was asked for and its status |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Structure and decisions |
| [DATABASE.md](DATABASE.md) | Tables and migrations |
| [API_DOCUMENTATION.md](API_DOCUMENTATION.md) | Endpoints |
| [docs/FEED_FORMAT.md](docs/FEED_FORMAT.md) | How to connect a price provider |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Going live |
| [TESTING.md](TESTING.md) | What is tested, and what is not |
| [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md) | Work done, bugs, decisions |
| [TODO.md](TODO.md) | What is left |
