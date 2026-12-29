import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/** Address of the Basketwise site this build talks to. */
const site = new URL(process.env.BASKETWISE_ORIGIN ?? 'http://localhost:3000').origin;
if (!site.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(site)) throw new Error('BASKETWISE_ORIGIN must use https');

const here = fileURLToPath(new URL('.', import.meta.url));
const out = `${here}dist`;
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await build({
  entryPoints: ['background', 'content', 'popup'].map((n) => `${here}src/${n}.ts`),
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  outdir: out,
  define: { __SITE__: JSON.stringify(site) },
});
await cp(`${here}src/popup.html`, `${out}/popup.html`);

// Match patterns cannot contain a port, so localhost builds allow every port.
const pattern = `${new URL(site).protocol}//${new URL(site).hostname}/*`;
await writeFile(
  `${out}/manifest.json`,
  JSON.stringify(
    {
      manifest_version: 3,
      name: 'Basketwise shopping helper',
      version: '0.1.0',
      description: 'Takes you through your Basketwise plan, product by product, on the supermarket site.',
      minimum_chrome_version: '120',
      permissions: ['storage'],
      host_permissions: [pattern],
      background: { service_worker: 'background.js' },
      action: { default_popup: 'popup.html', default_title: 'Basketwise' },
      content_scripts: [{ matches: ['https://www.tesco.com/*', 'https://www.sainsburys.co.uk/*'], js: ['content.js'], run_at: 'document_idle' }],
    },
    null,
    2,
  ),
);
console.log(`Extension built in ${out} for ${site}`);
