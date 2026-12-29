/**
 * Checks a running private demo, here or on the live address:
 *   DEMO_ORIGIN=... DEMO_PASSWORD=... node e2e/demo-check.mjs
 * It opens and compares the sample list. It changes nothing else.
 */
import assert from 'node:assert/strict';

const { DEMO_ORIGIN: site, DEMO_PASSWORD: password } = process.env;
const basic = (p) => `Basic ${Buffer.from(`demo:${p}`).toString('base64')}`;
let cookie = '';
const get = (path, init = {}) =>
  fetch(site + path, { redirect: 'manual', ...init, headers: { authorization: basic(password), ...(cookie && { cookie }), origin: site, 'content-type': 'application/json', ...init.headers } });
const check = async (name, fn) => {
  const t = Date.now();
  await fn();
  console.log(`ok   ${name} (${Date.now() - t} ms)`);
};

await check('no password, or a wrong one, is refused', async () => {
  for (const path of ['/', '/api/catalogue', '/api/health', '/_next/static/x.js']) assert.equal((await fetch(site + path)).status, 401, path);
  assert.equal((await fetch(site, { headers: { authorization: basic('wrong-password') } })).status, 401);
});
await check('home page, banner, styles', async () => {
  const res = await get('/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('x-robots-tag'), /noindex/);
  const html = await res.text();
  assert.match(html, /Demo prices/);
  assert.match(html, /Browse the aisles/);
  const css = /href="(\/_next\/[^"]+\.css[^"]*)"/.exec(html)[1];
  assert.equal((await get(css)).status, 200);
});
await check('information pages open', async () => {
  for (const path of ['how-it-works', 'help', 'returns', 'contact', 'about', 'terms', 'privacy', 'cookies', 'accessibility']) {
    const res = await get(`/${path}`);
    assert.equal(res.status, 200, path);
    assert.match(await res.text(), /<h1/, path);
  }
});
await check('search shows prices from both supermarkets', async () => {
  const html = await (await get('/search?q=milk')).text();
  assert.match(html, /Tesco/);
  assert.match(html, /Sainsbury/);
});
await check('demo account signs in and compares its list', async () => {
  const res = await get('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'demo@example.com', password }) });
  assert.equal(res.status, 200);
  const set = res.headers.get('set-cookie');
  assert.match(set, /HttpOnly/i);
  if (site.startsWith('https://')) assert.match(set, /Secure/i);
  cookie = set.split(';')[0];
  const { lists } = await (await get('/api/lists')).json();
  assert.ok(lists.length >= 1);
  const done = await (await get(`/api/lists/${lists[0].id}/optimise`, { method: 'POST', body: JSON.stringify({ delivery: false }) })).json();
  assert.equal(done.result.provenOptimal, true);
  assert.match(await (await get('/dashboard')).text(), /Demo Shopper/);
  assert.equal((await get('/api/admin/overview')).status, 403);
  assert.equal((await get('/api/auth/logout', { method: 'POST' })).status, 204);
});
await check('extension routes ask for their own token', async () => {
  const res = await fetch(`${site}/api/extension/plans`);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, 'not_paired');
});
console.log('Demo checks passed');
