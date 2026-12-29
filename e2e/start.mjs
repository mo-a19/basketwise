/** Starts and stops the parts that the browser tests need. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));
const chosen = process.env.E2E_BROWSER || 'chromium';
/** E2E_BROWSER=msedge uses the installed Edge, for computers that refuse Playwright's own browser. A path to a browser works too. */
export const browserChoice = /[\\/]/.test(chosen) ? { executablePath: chosen } : { channel: chosen };
const processes = [];

/** Starts a program and collects what it prints. */
export function run(name, args, cwd, env, command = process.execPath) {
  const p = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = [];
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => lines.push(d.toString()));
  p.on('error', (err) => lines.push(`${err.message}\n`));
  processes.push({ name, p, lines });
  return { p, lines };
}

export async function waitUntil(what, ready, seconds = 40) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; ) {
    if (await Promise.resolve(ready()).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${what} did not happen in ${seconds} seconds`);
}
export const waitFor = (url) => waitUntil(`An answer from ${url}`, () => fetch(url).then((r) => r.ok));

/**
 * An empty database in memory. Returns the API's settings for it. It mixes up
 * the answers when several connections are open, so the API may use only one.
 * E2E_DATABASE_URL uses an empty PostgreSQL test database instead.
 */
export async function database(port) {
  if (process.env.E2E_DATABASE_URL) return { DATABASE_URL: process.env.E2E_DATABASE_URL };
  const { lines } = run('database', ['scripts/dev-db.mjs', 'memory', String(port)], root, {});
  await waitUntil('The database start', () => lines.join('').includes('ready'));
  return { DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`, DATABASE_POOL: '1' };
}

export function printLogs() {
  for (const { name, lines } of processes) console.error(`--- ${name}\n${lines.join('').slice(-1500)}`);
}
export function stopAll() {
  for (const { p } of processes) p.kill();
}
