/**
 * Runs the API's Python, wherever this computer keeps it:
 *   node scripts/python.mjs -m basketwise_api
 * It looks for apps/api-py/.venv first, then the PYTHON setting, then python.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const folder = fileURLToPath(new URL('../apps/api-py/', import.meta.url));
const windows = process.platform === 'win32';
const own = folder + (windows ? '.venv\\Scripts\\python.exe' : '.venv/bin/python');
export const python = existsSync(own) ? own : process.env.PYTHON || (windows ? 'python' : 'python3');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const child = spawn(python, process.argv.slice(2), { cwd: folder, stdio: 'inherit' });
  child.on('error', (err) => {
    console.error(`Python could not be started: ${err.message}. See README.md.`);
    process.exit(1);
  });
  child.on('exit', (code) => process.exit(code ?? 1));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
}
