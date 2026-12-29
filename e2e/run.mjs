/**
 * End-to-end test: starts the API and the built site, then drives them and the
 * extension in Chromium. Build first with `npm run build`.
 *
 * No request reaches a real supermarket. Their addresses are answered with a
 * blank test page, and all prices are the invented demo ones.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { folder, python } from '../scripts/python.mjs';
import { startFakeAi } from './fake-ai.mjs';
import { browserChoice, database, printLogs, root, run, stopAll, waitFor } from './start.mjs';

const out = `${root}e2e/output`;
const SITE = 'http://localhost:3000';
await rm(out, { recursive: true, force: true });
await mkdir(`${out}/mail`, { recursive: true });
execFileSync(python, [`${root}e2e/feeds.py`, out], { stdio: 'inherit' });

// The AI is a stand-in with fixed replies.
const ai = await startFakeAi();
let context;
const problems = [];
try {
  run('api', ['-m', 'basketwise_api'], folder, {
    NODE_ENV: 'development', ...(await database(54331)), CATALOGUE_SOURCE: 'feed', FEED_URL_TESCO: `${out}/tesco.ndjson`, FEED_URL_SAINSBURYS: `${out}/sainsburys.ndjson`,
    ADMIN_EMAILS: 'admin@example.com', MAIL_OUTBOX_DIR: `${out}/mail`, WEB_ORIGIN: SITE,
    ANTHROPIC_API_KEY: 'test-key-not-real', ANTHROPIC_BASE_URL: ai.url,
  }, python);
  // npm may install next at the root or inside the web app.
  run('web', [createRequire(`${root}apps/web/package.json`).resolve('next/dist/bin/next'),'start', '-p', '3000'], `${root}apps/web`, { NODE_ENV: 'production' });
  await waitFor('http://127.0.0.1:4000/api/health');
  await waitFor(SITE);
  for (let i = 0; i < 50; i++) {
    const { categories } = await (await fetch(`${SITE}/api/catalogue`)).json();
    if (categories.find((c) => c.id === 'pets').productCount > 0) break;
    await new Promise((r) => setTimeout(r, 200));
  }

  const ext = `${root}apps/extension/dist`;
  context = await chromium.launchPersistentContext('', {
    ...browserChoice, headless: true, viewport: { width: 1280, height: 900 }, args: [
      // Chromium may open connections early, before the answers below replace them. This keeps it on this computer.
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
      `--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
    ],
  });
  context.setDefaultTimeout(10_000);
  const external = [];
  await context.route(/^https:\/\//, (route) => {
    external.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Test shop</title><h1>Test shop page</h1>' });
  });
  const watch = (p) => {
    p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    p.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()} (${p.url()})`));
  };
  const page = await context.newPage();
  watch(page);
  const shot = (name, p = page) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  const step = async (name, fn) => {
    await fn();
    console.log(`ok   ${name}`);
  };
  const mailLink = async (to) => {
    for (const f of (await readdir(`${out}/mail`)).sort().reverse()) {
      const mail = JSON.parse(await readFile(`${out}/mail/${f}`, 'utf8'));
      if (mail.to === to) return /https?:\S+/.exec(mail.text)[0];
    }
    throw new Error(`No email for ${to}`);
  };
  const signUp = async (p, email, password = 'correct horse battery') => {
    await p.goto(`${SITE}/register`);
    await p.getByLabel('Name').fill('Sam Test');
    await p.getByLabel('Email').fill(email);
    await p.getByLabel('Password').fill(password);
    await p.getByRole('button', { name: 'Create account' }).click();
    await p.getByText('Check your email').waitFor();
    await p.goto(await mailLink(email));
    await p.getByRole('button', { name: 'Confirm email address' }).click();
    await p.getByText('is confirmed').waitFor();
    await p.goto(`${SITE}/login?next=/basket`);
    await p.getByLabel('Email').fill(email);
    await p.getByLabel('Password').fill(password);
    await p.getByRole('button', { name: 'Sign in' }).click();
    await p.waitForURL('**/basket');
  };

  await step('guest searches, compares and fills a basket', async () => {
    await page.goto(SITE);
    await shot('home');
    await page.locator('#q-home').fill('beans');
    await page.locator('#q-home').press('Enter');
    await page.waitForURL('**/search?q=beans');
    await shot('search');
    await page.getByRole('button', { name: /^Add Heinz Baked Beans in Tomato Sauce 4 x 415g/ }).click();
    await page.getByRole('link', { name: /^Heinz Baked Beans in Tomato Sauce 4 x 415g/ }).click();
    await page.getByRole('heading', { level: 1, name: /Heinz/ }).waitFor();
    assert.equal(await page.locator('table').first().locator('tbody tr').count(), 2);
    await shot('product');
    await page.getByRole('link', { name: 'Compare', exact: true }).click();
    await page.getByLabel('Find a product to compare').fill('branston');
    await page.getByRole('button', { name: 'Find' }).click();
    await page.getByRole('link', { name: /^Branston/ }).click();
    await page.getByRole('columnheader', { name: /Branston/ }).waitFor();
    await shot('compare');
    for (const [q, name] of [['semi skimmed', 'Add'], ['lurpak', 'Add'], ['colgate', 'Add'], ['fusilli', 'Add']]) {
      await page.goto(`${SITE}/search?q=${encodeURIComponent(q)}`);
      await page.getByRole('main').getByRole('button', { name: new RegExp(`^${name} `) }).first().click();
    }
  });

  await step('guest compares totals, and options change the result', async () => {
    await page.goto(`${SITE}/results`);
    // The pasta is only sold at Sainsbury's, whose £25 minimum this basket does not reach.
    await page.getByRole('heading', { name: 'No delivery order covers this basket' }).waitFor();
    await page.getByLabel('In store, no delivery fees').check();
    await page.getByText('with no delivery fees').waitFor();
    const inStore = await page.locator('#answer').innerText();
    assert.match(inStore, /^Cheapest: split between/);
    const before = await page.locator('.flash').nth(1).innerText();
    await page.getByLabel('Clubcard (Tesco)').check();
    await page.getByText(/Clubcard Price £3.30/).waitFor();
    assert.notEqual(before, await page.locator('.flash').nth(1).innerText());
    await shot('results');
    await page.getByLabel('Swap between own-label').uncheck();
    await page.getByLabel('Allow splitting').uncheck();
    await page.getByRole('heading', { name: 'No single supermarket sells everything here' }).waitFor();
  });

  await step('shopper registers, keeps the basket and saves it as a list', async () => {
    await signUp(page, 'sam@example.com');
    await page.getByRole('heading', { name: 'Your basket' }).waitFor();
    await shot('basket');
    await page.getByLabel('Save as a list').fill('Big shop');
    await page.getByRole('button', { name: 'Save list' }).click();
    await page.waitForURL('**/lists/*');
    await page.getByRole('button', { name: /^One more Colgate/ }).click();
    await page.getByRole('group', { name: /Colgate/ }).getByText('2').waitFor();
    await shot('list');
    await page.getByRole('link', { name: 'Compare totals' }).click();
    await page.getByLabel('In store, no delivery fees').check();
    await page.getByText('with no delivery fees').waitFor();
    await page.getByText('Ready for the extension').waitFor();
    await page.goto(`${SITE}/dashboard`);
    await page.getByRole('link', { name: 'Big shop', exact: true }).waitFor();
    await shot('dashboard');
  });

  await step('AI list suggests products, and only the checked ones reach the basket', async () => {
    ai.reply({
      items: [
        { name: 'Bread', packs: 1, searches: ['bread'] },
        { name: 'Bacon', packs: 2, searches: ['bacon'] },
        { name: 'Bananas', packs: 1, searches: ['bananas'] },
        { name: 'Saffron', packs: 1, searches: ['saffron'] },
      ],
    });
    await page.goto(SITE);
    await page.getByRole('link', { name: 'Turn a list or a meal' }).click();
    await page.getByLabel('What do you need?').fill('bacon sandwiches, bananas and saffron');
    await page.getByRole('button', { name: 'Make my list' }).click();
    await page.getByRole('heading', { name: 'Check your list' }).waitFor();
    await page.getByText('Saffron. You will need to buy this separately').waitFor();
    await page.getByLabel('Product for Bread').selectOption({ label: 'Warburtons Toastie Thick Sliced White Bread 800g' });
    await page.getByRole('button', { name: /^Remove .*Bananas/ }).click();
    await shot('ai-list');
    await page.setViewportSize({ width: 375, height: 800 });
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, 'AI list is too wide');
    await shot('mobile-ai-list');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('button', { name: 'Add 2 products to basket' }).click();
    await page.waitForURL('**/basket');
    await page.getByRole('group', { name: /Bacon/ }).getByText('2').waitFor();
    await page.getByRole('group', { name: /Warburtons/ }).getByText('1').waitFor();
    assert.equal(await page.getByRole('main').getByText('Bananas').count(), 0);
    ai.reply({ status: 529 });
    await page.goto(`${SITE}/ai-list`);
    await page.getByLabel('What do you need?').fill('milk');
    await page.getByRole('button', { name: 'Make my list' }).click();
    await page.getByText('The AI list is busy').waitFor();
    problems.splice(0, problems.length, ...problems.filter((p) => !/503/.test(p)));
  });

  await step('extension pairs, guides the shop and reports the outcome', async () => {
    await page.goto(`${SITE}/extension`);
    await page.getByRole('button', { name: 'Get a connection code' }).click();
    const code = (await page.locator('.price.text-3xl').innerText()).trim();
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const id = new URL(worker.url()).host;
    const popup = await context.newPage();
    watch(popup);
    // Opened as a page here, but Chrome treats it as an extension view.
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await popup.getByLabel('Connection code').fill('WRONG');
    await popup.getByRole('button', { name: 'Connect' }).click();
    await popup.getByText('wrong or has expired').waitFor();
    problems.splice(0, problems.length, ...problems.filter((p) => !/400|popup/.test(p)));
    await popup.getByLabel('Connection code').fill(code);
    await popup.getByRole('button', { name: 'Connect' }).click();
    await popup.getByRole('heading', { name: 'Big shop' }).first().waitFor();
    await shot('extension-popup', popup);
    const opened = context.waitForEvent('page');
    await popup.getByRole('button', { name: /^Tesco:/ }).first().click();
    const shop = await opened;
    await shop.waitForURL('https://www.tesco.com/**');
    await shop.locator('#basketwise-panel').waitFor({ state: 'attached' });
    await shop.waitForTimeout(300);
    await shot('extension-panel', shop);
    const transfer = () => worker.evaluate(async () => (await chrome.storage.local.get('transfer')).transfer);
    const first = await transfer();
    assert.equal(first.index, 0);
    // Pages cannot see inside the panel, so use it as a keyboard shopper would.
    const press = async () => {
      await shop.keyboard.press('Tab');
      await shop.keyboard.press('Enter');
    };
    for (let n = 0; n < first.items.length; n++) {
      await shop.locator('#basketwise-panel').waitFor({ state: 'attached' });
      await shop.waitForTimeout(250);
      await press();
      await assert.doesNotReject(async () => {
        for (let i = 0; i < 40; i++) {
          if ((await transfer())?.index === n + 1) return;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error(`Item ${n + 1} was not recorded`);
      });
    }
    await shop.waitForTimeout(400);
    await shot('extension-done', shop);
    const last = await transfer();
    assert.equal(last.reported, true);
    assert.ok(last.items.every((i) => i.outcome === 'added'));
    assert.ok(external.every((u) => u.startsWith('https://www.tesco.com/')), 'Only the chosen supermarket was opened');
    await shop.close();
    await popup.close();
  });

  await step('admin reviews a match and updates prices', async () => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('link', { name: 'Sign in' }).first().waitFor();
    await signUp(page, 'admin@example.com');
    await page.getByRole('link', { name: 'Admin' }).click();
    await page.getByRole('heading', { name: 'Recent price updates' }).waitFor();
    await page.getByRole('button', { name: 'Update prices' }).first().click();
    await page.getByRole('button', { name: 'Updating…' }).waitFor({ state: 'detached' });
    await shot('admin');
    await page.getByRole('button', { name: 'Match review' }).click();
    await page.getByRole('button', { name: 'Accept' }).waitFor();
    await shot('admin-matches');
    await page.getByRole('button', { name: 'Accept' }).click();
    await page.getByText('Nothing to review').waitFor();
    for (const t of ['Products', 'Categories', 'Users', 'Logs']) {
      await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: t }).click();
      await page.waitForTimeout(250);
      assert.equal(await page.getByRole('main').getByRole('alert').count(), 0, `${t} tab shows an error`);
    }
  });

  await step('every footer link opens a page with its own heading', async () => {
    await page.goto(SITE);
    const links = await page.locator('footer a').evaluateAll((all) => all.map((a) => a.getAttribute('href')));
    assert.ok(links.length >= 14);
    const titles = new Set();
    for (const path of links) {
      const res = await page.goto(SITE + path);
      assert.equal(res.status(), 200, path);
      titles.add(await page.getByRole('heading', { level: 1 }).innerText());
    }
    assert.equal(titles.size, links.length);
    for (const path of ['/how-it-works', '/terms', '/privacy', '/returns']) {
      await page.goto(SITE + path);
      await shot(`info${path.replace('/', '-')}`);
    }
  });

  await step('pages fit a phone screen', async () => {
    await page.setViewportSize({ width: 375, height: 800 });
    for (const path of ['/', '/search?q=beans', '/basket', '/results', '/dashboard', '/admin', '/account', '/extension', '/login', '/register', '/how-it-works', '/help', '/returns', '/contact', '/about', '/terms', '/privacy', '/cookies', '/accessibility']) {
      await page.goto(SITE + path);
      await page.waitForTimeout(500);
      if (path === '/results') {
        await page.getByRole('button', { name: /^Options/ }).click();
        await page.getByLabel('In store, no delivery fees').check();
        await page.getByRole('heading', { name: 'What to buy where' }).waitFor();
        await page.getByRole('button', { name: 'Hide options' }).click();
      }
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(extra <= 0, `${path} is ${extra}px too wide`);
      if (['/', '/results', '/privacy'].includes(path) || path.startsWith('/search')) await shot(`mobile-${path.replace(/\W+/g, '') || 'home'}`);
    }
  });

  await step('missing pages say so', async () => {
    const res = await page.goto(`${SITE}/product/00000000-0000-4000-8000-000000000000`);
    assert.equal(res.status(), 404);
    await page.getByRole('heading', { name: /find that page/ }).waitFor();
    problems.splice(0, problems.length, ...problems.filter((p) => !/404/.test(p)));
  });

  assert.deepEqual(problems, [], 'Browser errors were reported');
  console.log('All end-to-end checks passed');
} catch (err) {
  console.error('FAILED', err);
  if (problems.length) console.error('Browser problems:', problems);
  await context?.pages().at(-1)?.screenshot({ path: `${out}/failure.png` }).catch(() => undefined);
  printLogs();
  process.exitCode = 1;
} finally {
  await context?.close();
  stopAll();
  await ai.stop();
}
