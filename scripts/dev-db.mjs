/**
 * The development database: PostgreSQL inside Node.js, so there is nothing to install.
 * It mixes up the answers when several connections are open: set DATABASE_POOL=1.
 * Only this computer can reach it. The live site uses a real PostgreSQL server.
 *
 *   node scripts/dev-db.mjs [folder | memory] [port]
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const [folder = fileURLToPath(new URL('../.data/pglite', import.meta.url)), port = '54329'] = process.argv.slice(2);
if (folder !== 'memory') mkdirSync(resolve(folder), { recursive: true });
const db = folder === 'memory' ? await PGlite.create() : await PGlite.create(resolve(folder));
const server = new PGLiteSocketServer({ db, port: Number(port), host: '127.0.0.1', maxConnections: 10 });
await server.start();
console.log(`Development database ready on 127.0.0.1:${port}`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await server.stop();
    await db.close();
    process.exit(0);
  });
}
