/**
 * Tests the private demo as it will be hosted: demo-server.mjs in front, and the
 * API behind a stand-in for its free host, which falls asleep on request.
 * Build first with `npm run build:demo`.
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { chromium } from 'playwright';
import { folder, python } from '../scripts/python.mjs';
import { browserChoice, database, printLogs, root, run, stopAll, waitFor, waitUntil } from './start.mjs';

const PASSWORD = 'demo-password-1';
const SECRET = 'e2e-secret-that-is-not-used-anywhere';
const SITE = 'http://localhost:3100';
const API = 'http://127.0.0.1:4110';
const out = `${root}e2e/output`;
await mkdir(out, { recursive: true });
const basic = { authorization: `Basic ${Buffer.from(`demo:${PASSWORD}`).toString('base64')}` };

/** The free host: while asleep it answers with its own page, and the first request wakes it after `slow` ms. */
const host = { asleep: false, broken: false, slow: 6_000, seen: [] };
const sleepy = createServer((req, res) => {
  if (host.asleep) {
    host.timer ??= setTimeout(() => Object.assign(host, { asleep: false, timer: undefined }), host.slow);
    res.writeHead(503, { 'content-type': 'text/html' }).end('<h1>Service waking up</h1>');
    return;
  }
  if (host.broken) return void req.socket.destroy();
  host.seen.push({ url: req.url, headers: req.headers });
  const up = request(API + req.url, { method: req.method, headers: req.headers }, (r) => r.pipe(res.writeHead(r.statusCode, r.headers)));
  up.on('error', () => res.writeHead(502).end());
  req.pipe(up);
});
/** demo-server.mjs trusts an answer for a minute, so a test must also make it forget. */
async function fallAsleep() {
  host.asleep = true;
  await fetch(`${SITE}/api/catalogue`, { headers: basic });
}

const step = async (name, fn) => {
  await fn();
  console.log(`ok   ${name}`);
};
let browser;
try {
  await new Promise((r) => sleepy.listen(4111, '127.0.0.1', r));
  run('api', ['-m', 'basketwise_api'], folder, {
    DEMO_MODE: 'true', DEMO_PASSWORD: PASSWORD, API_SHARED_SECRET: SECRET, ...(await database(54332)), WEB_ORIGIN: SITE, PORT: '4110',
  }, python);
  const demo = run('site', ['demo-server.mjs'], root, {
    DEMO_ORIGIN: SITE, DEMO_PASSWORD: PASSWORD, API_ORIGIN: 'http://127.0.0.1:4111', API_SHARED_SECRET: SECRET, PORT: '3100', DATABASE_URL: '',
  });
  await waitFor(`${API}/api/health`);
  await waitUntil('The self-check', () => demo.lines.join('').includes('Self-check /privacy'));
  await step('the self-check in the log passes', () => assert.equal(demo.lines.join('').match(/Self-check \S+: ok/g)?.length, 3));

  // In the background, because this process also answers for the stand-in host.
  const check = run('demo-check', ['e2e/demo-check.mjs'], root, { DEMO_ORIGIN: SITE, DEMO_PASSWORD: PASSWORD });
  const code = await new Promise((r) => check.p.on('exit', r));
  console.log(check.lines.join('').trim());
  assert.equal(code, 0);

  await step('the API refuses everyone but the website', async () => {
    assert.equal((await fetch(`${API}/api/catalogue`)).status, 403);
    assert.equal((await fetch(`${API}/api/catalogue`, { headers: { 'x-basketwise-secret': 'x'.repeat(36) } })).status, 403);
    assert.deepEqual(await (await fetch(`${API}/api/health`)).json(), { status: 'ok' });
  });
  await step('the site password never reaches the API host, and the secret never reaches a visitor', async () => {
    for (const { url, headers } of host.seen) {
      assert.ok(!JSON.stringify(headers).includes(basic.authorization.slice(6)), url);
      assert.equal(headers['x-basketwise-secret'], SECRET);
    }
    const res = await fetch(`${SITE}/api/catalogue`, { headers: basic });
    assert.ok(!(JSON.stringify([...res.headers]) + (await res.text())).includes(SECRET));
    for (const path of ['/', '/api/catalogue', '/login']) assert.ok(!(await (await fetch(SITE + path, { headers: basic })).text()).includes(SECRET), path);
  });
  await step('the password cannot be skipped through the extension path', async () => {
    const status = (path) => new Promise((done) => request(`${SITE}`, { path }, (r) => done(r.resume().statusCode)).end());
    for (const path of ['/api/extension/../catalogue', '/api/extension/%2e%2e/catalogue', '/api/extension/..%2fcatalogue', '/api/extension/', '/api/extension/x/../../catalogue', '/api/extension\\..\\catalogue', '//x/api/catalogue']) {
      assert.equal(await status(path), 401, path);
    }
  });
  await step('the API sees the visitor, not the website, and nobody can pretend to be someone else', async () => {
    const seen = async (path, headers) => {
      host.seen.length = 0;
      await (await fetch(SITE + path, { headers: { ...basic, ...headers } })).text();
      assert.ok(host.seen.length);
      return [...new Set(host.seen.map((s) => s.headers['x-basketwise-visitor']))];
    };
    for (const path of ['/api/catalogue', '/']) {
      assert.deepEqual(await seen(path, { 'x-forwarded-for': '6.6.6.6, 203.0.113.9', 'x-basketwise-visitor': '7.7.7.7' }), ['203.0.113.9'], path);
    }
  });

  browser = await chromium.launch(browserChoice);
  const page = await (await browser.newContext({ httpCredentials: { username: 'demo', password: PASSWORD }, viewport: { width: 1280, height: 800 } })).newPage();
  page.setDefaultTimeout(30_000);
  await step('a visitor to a sleeping demo gets a friendly page that opens the site by itself', async () => {
    await fallAsleep();
    assert.equal((await page.goto(`${SITE}/search?q=milk`)).status(), 503);
    await page.getByRole('heading', { name: 'Starting the demo, please wait' }).waitFor();
    await page.screenshot({ path: `${out}/demo-starting.png` });
    await page.getByRole('link', { name: /Semi Skimmed/ }).first().waitFor();
  });
  await step('sign-in waits for a sleeping API and then goes through', async () => {
    await page.goto(`${SITE}/login`);
    await page.getByLabel('Email').fill('demo@example.com');
    await page.getByLabel('Password').fill(PASSWORD);
    await fallAsleep();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByText('Starting the demo, please wait.').waitFor();
    await page.screenshot({ path: `${out}/demo-sign-in-waiting.png` });
    await page.getByText('Demo Shopper').first().waitFor();
    assert.equal(await page.getByText('Starting the demo').count(), 0);
  });
  await step('following a link while the API sleeps also waits', async () => {
    await page.goto(SITE);
    await page.waitForLoadState('networkidle');
    await fallAsleep();
    await page.getByRole('link', { name: 'Browse', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Starting the demo, please wait' }).waitFor();
    await page.getByRole('button', { name: /^Add / }).first().waitFor();
  });
  await step('a change is never sent twice when the connection breaks', async () => {
    host.broken = true;
    const res = await fetch(`${SITE}/api/auth/logout`, { method: 'POST', headers: { ...basic, origin: SITE } });
    host.broken = false;
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error.code, 'no_answer');
  });
  await step('the extension gets a clear message while the API sleeps', async () => {
    await fallAsleep();
    const res = await fetch(`${SITE}/api/extension/plans`);
    assert.equal(res.status, 503);
    assert.match((await res.json()).error.message, /demo is starting/);
  });
  console.log('All demo checks passed');
} catch (err) {
  console.error('FAILED', err);
  printLogs();
  process.exitCode = 1;
} finally {
  await browser?.close();
  stopAll();
  sleepy.close();
  sleepy.closeAllConnections();
}
