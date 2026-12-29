/**
 * Private demo for hosts that run a single Node.js app. Serves the website
 * behind a password, and passes every /api request on to the Python API, which
 * runs on another host. Visitors only ever see this address.
 * Build with `npm run build:demo`. Not for the public launch: see DEPLOYMENT.md.
 *
 *   DEMO_ORIGIN        public address, for example https://demo.example.com
 *   DEMO_PASSWORD      12 characters or more
 *   API_ORIGIN         address of the Python API
 *   API_SHARED_SECRET  32 characters or more, the same as in the API's settings
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { duplexPair } from 'node:stream';
import { fileURLToPath } from 'node:url';

const { DEMO_ORIGIN, DEMO_PASSWORD = '', API_ORIGIN, API_SHARED_SECRET = '', TRUST_PROXY = '1' } = process.env;
/** The secret may only travel over HTTPS, or inside this computer. */
const safeAddress = (s) => URL.canParse(s) && (new URL(s).protocol === 'https:' || ['127.0.0.1', 'localhost'].includes(new URL(s).hostname));
const missing = [
  !URL.canParse(DEMO_ORIGIN) && 'DEMO_ORIGIN',
  !safeAddress(API_ORIGIN) && 'API_ORIGIN (starting with https)',
  DEMO_PASSWORD.length < 12 && 'DEMO_PASSWORD (12 characters or more)',
  API_SHARED_SECRET.length < 32 && 'API_SHARED_SECRET (32 characters or more)',
].filter(Boolean);

const digest = (s) => createHash('sha256').update(s).digest();
const expected = digest(DEMO_PASSWORD);
function allowed(req) {
  const [scheme, value] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Basic' || !value) return false;
  const given = Buffer.from(value, 'base64').toString();
  return timingSafeEqual(digest(given.slice(given.indexOf(':') + 1)), expected);
}

const send = (res, status, type, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', ...headers });
  res.end(body);
};
const text = (res, status, body, headers) => send(res, status, 'text/plain', body, headers);
const failure = (res, status, code, message, headers) => send(res, status, 'application/json', JSON.stringify({ error: { code, message } }), headers);

// ---- The Python API. On a free plan it sleeps after 15 quiet minutes and needs about a minute to wake. ----

const VISITOR = 'x-basketwise-visitor';
const MAX_BODY = 100 * 1024;
/** How long an answer proves that the API is awake. */
const FRESH = 60_000;
/** How long a visitor's request waits for a sleeping API before we say so. */
const PATIENCE = 2_500;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
let heardFrom = 0;
let waking = null;

/** The request did not reach the API, so it is safe to send again. */
class Asleep extends Error {}
/** The connection broke during a change, so nobody knows whether it was made. */
class Unanswered extends Error {}

/** One request to the API. Throws Asleep when something other than the API answers, such as the host's own waiting page. */
async function callApi(path, { method = 'GET', headers = {}, body, wait = 60_000 } = {}) {
  let res;
  try {
    res = await fetch(new URL(API_ORIGIN).origin + path, {
      method, body, redirect: 'manual', signal: AbortSignal.timeout(wait),
      headers: { ...headers, 'accept-encoding': 'identity', 'x-basketwise-secret': API_SHARED_SECRET },
    });
  } catch (err) {
    heardFrom = 0;
    const code = err.cause?.code ?? err.name;
    // Once the API may have received a change, it must not be sent again.
    if (method !== 'GET' && code !== 'ECONNREFUSED') throw new Unanswered(code);
    throw new Asleep(code);
  }
  if (!res.headers.has('x-basketwise-api')) {
    heardFrom = 0;
    await res.body?.cancel();
    throw new Asleep(`status ${res.status}`);
  }
  heardFrom = Date.now();
  return res;
}

/** Calls the API until it answers. Everyone who is waiting shares the same attempt. */
function wake() {
  waking ??= (async () => {
    const started = Date.now();
    for (;;) {
      const problem = await callApi('/api/health').then(() => null, (err) => err.message);
      if (!problem) break;
      if (Date.now() - started > 5 * 60_000) {
        console.error(`The API has not answered for 5 minutes (${problem}). Check that it is running and that API_ORIGIN is right.`);
        break;
      }
      await pause(2_000);
    }
  })().finally(() => (waking = null));
  return waking;
}

async function awake() {
  if (Date.now() - heardFrom > FRESH) await Promise.race([wake(), pause(PATIENCE)]);
  return Date.now() - heardFrom <= FRESH;
}

/** The visitor's own address, as the host's proxy reports it. Rate limits depend on it. */
function visitorOf(req) {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const chain = [req.socket.remoteAddress ?? 'unknown', ...forwarded.reverse()];
  return chain[Math.min(Number(TRUST_PROXY) || 0, chain.length - 1)];
}

const starting = (res) => failure(res, 503, 'starting', 'The demo is starting. This takes about a minute. Please try again shortly.', { 'Retry-After': '5' });
/** What the API needs to see. The site password in particular stays here. */
const PASS_ON = ['content-type', 'cookie', 'origin', 'user-agent'];

async function forward(req, res, { pathname, search }, extension) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size <= MAX_BODY) parts.push(part);
  }
  if (size > MAX_BODY) return failure(res, 413, 'bad_request', 'The request could not be read');
  if (!(await awake())) return starting(res);

  const headers = { [VISITOR]: visitorOf(req) };
  for (const name of [...PASS_ON, ...(extension ? ['authorization'] : [])]) if (req.headers[name]) headers[name] = req.headers[name];
  const reply = await callApi(pathname + search, { method: req.method, headers, body: size ? Buffer.concat(parts) : undefined });
  const out = {};
  for (const name of ['content-type', 'cache-control', 'x-content-type-options']) if (reply.headers.has(name)) out[name] = reply.headers.get(name);
  const cookies = reply.headers.getSetCookie();
  if (cookies.length) out['set-cookie'] = cookies;
  const content = Buffer.from(await reply.arrayBuffer());
  res.writeHead(reply.status, out);
  res.end(content);
}

// ---- The website ----

/** Shown while the API wakes. It uses the site's colours and needs nothing else, because nothing else is ready. */
const WAITING = `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="4"><title>Starting the demo | Basketwise</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f5f2;color:#1e211f;font:1rem/1.5 system-ui,sans-serif}
main{margin:1rem;max-width:28rem;padding:2rem;background:#fff;border:1px solid #d9ddd7;border-radius:.5rem}
h1{margin:0;font-size:1.6rem;line-height:1.2}p{margin:.75rem 0 0;color:#5c635e}
</style></head>
<body><main role="status"><h1>Starting the demo, please wait</h1>
<p>It goes to sleep when nobody is using it, and takes about a minute to wake up. This page opens by itself when it is ready.</p></main></body></html>`;
const wait = (res) => send(res, 503, 'text/html', WAITING, { 'Retry-After': '5' });

let page;
async function handle(req, res) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (missing.length) return text(res, 503, `This demo is not set up yet. Missing settings: ${missing.join(', ')}.`);
  if (!URL.canParse(req.url, 'http://site')) return text(res, 400, 'Bad request');
  // Resolves any ".." first, so that the path checked here is the path used.
  const url = new URL(req.url, 'http://site');
  // The extension signs in with its own token, which uses the same header.
  const extension = /^\/api\/extension\/[a-z]+$/.test(url.pathname);
  if (!extension && !allowed(req)) {
    return text(res, 401, 'This is a private demo. Ask for the password.', { 'WWW-Authenticate': 'Basic realm="Private demo", charset="UTF-8"' });
  }
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return forward(req, res, url, extension);

  // Styles, scripts and photos do not need the API. Every page does.
  const file = url.pathname.startsWith('/_next/') || /\.[a-z0-9]+$/i.test(url.pathname);
  if (!page || (!file && !(await awake()))) return wait(res);
  // For apps/web/src/lib/server.ts. This also replaces anything a visitor sent under that name.
  req.headers[VISITOR] = visitorOf(req);
  return page(req, res);
}

function answer(req, res) {
  handle(req, res).catch((err) => {
    if (err instanceof Unanswered) console.error(`The API stopped answering (${err.message})`);
    else if (!(err instanceof Asleep)) console.error('Request failed:', err);
    if (res.headersSent) res.destroy();
    else if (err instanceof Asleep) starting(res);
    else if (err instanceof Unanswered) failure(res, 502, 'no_answer', 'The demo stopped answering. Check whether your change was saved before you try again.');
    else failure(res, 500, 'internal', 'Something went wrong. Please try again.');
  });
}

async function start() {
  process.env.NODE_ENV = 'production';
  const origin = new URL(DEMO_ORIGIN).origin;
  void wake();

  const web = fileURLToPath(new URL('./apps/web', import.meta.url));
  const next = createRequire(`${web}/package.json`)('next');
  const site = next({ dev: false, dir: web });
  await site.prepare();
  // Pages read the API with this instead of fetch: see apps/web/src/lib/server.ts.
  globalThis.basketwiseApi = (url, { headers }) => {
    const { pathname, search } = new URL(url);
    return callApi(pathname + search, { headers });
  };
  page = site.getRequestHandler();
  console.log(`Private demo running for ${origin}`);
  await wake();
  await selfCheck(origin);
}

/** Loads a few pages so that the log shows whether visitors can see prices. */
async function selfCheck(origin) {
  const visit = inMemory(page);
  for (const [path, expected] of [['/', 'Browse the aisles'], ['/search?q=milk', 'href="/product/'], ['/privacy', 'Who is responsible']]) {
    const res = await visit(origin + path);
    const good = res.ok && (await res.text()).includes(expected);
    console[good ? 'log' : 'error'](`Self-check ${path}: ${good ? 'ok' : `failed with status ${res.status}`}`);
  }
}
/**
 * Calls a request handler like fetch, without opening a port. Hosts such as
 * Hostinger take over listen(), so a second local server cannot be used.
 */
function inMemory(handler) {
  const server = createServer(handler);
  return (url) =>
    new Promise((resolve, reject) => {
      const { host, pathname, search } = new URL(url);
      const [client, remote] = duplexPair();
      server.emit('connection', remote);
      request({ createConnection: () => client, path: pathname + search, headers: { host, connection: 'close' } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('error', reject);
        res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode })));
      }).on('error', reject).end();
    });
}

// No top-level await in this file: some hosts load it with require().
createServer(answer).listen(process.env.PORT || 3000);
if (missing.length) console.error(`Missing settings: ${missing.join(', ')}`);
else start().catch((err) => {
  console.error('The demo could not start:', err);
  process.exit(1);
});
