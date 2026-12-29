/**
 * Runs the whole private demo on this computer, as it will be hosted:
 *   npm run build:demo
 *   npm run try:demo
 * It uses a database in memory, so it touches nothing real and forgets everything when it stops.
 */
import { randomBytes } from 'node:crypto';
import { database, printLogs, root, run, stopAll, waitFor, waitUntil } from '../e2e/start.mjs';
import { folder, python } from './python.mjs';

const PASSWORD = 'try-the-demo';
const SITE = 'http://localhost:3000';
const API_SHARED_SECRET = randomBytes(24).toString('hex');

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => (stopAll(), process.exit(0)));
try {
  console.log('Starting...');
  run('api', ['-m', 'basketwise_api'], folder, {
    NODE_ENV: 'development', DEMO_MODE: 'true', DEMO_PASSWORD: PASSWORD, API_SHARED_SECRET, ...(await database(54330)), WEB_ORIGIN: SITE, PORT: '4000', HOST: '127.0.0.1',
  }, python);
  await waitFor('http://127.0.0.1:4000/api/health');
  const site = run('site', ['demo-server.mjs'], root, { DEMO_ORIGIN: SITE, DEMO_PASSWORD: PASSWORD, API_ORIGIN: 'http://127.0.0.1:4000', API_SHARED_SECRET, PORT: '3000' });
  await waitUntil('The website start', () => site.lines.join('').includes('Self-check /privacy'));
  console.log(`
The demo is running: ${SITE}
Site password:       ${PASSWORD} (any user name)
Sample account:      demo@example.com with the same password

Press Ctrl+C to stop.`);
} catch (err) {
  console.error(`The demo could not start: ${err.message}`);
  printLogs();
  stopAll();
  process.exitCode = 1;
}
