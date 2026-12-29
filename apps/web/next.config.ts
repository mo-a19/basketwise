import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const api = process.env.API_ORIGIN ?? 'http://127.0.0.1:4000';

const config: NextConfig = {
  transpilePackages: ['@basketwise/core'],
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
  poweredByHeader: false,
  // Keeps the API on the same origin, so the session cookie is first-party.
  // Next.js reads this at build time: set API_ORIGIN before `next build`.
  rewrites: async () => [{ source: '/api/:path*', destination: `${api}/api/:path*` }],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        // Reset links carry a token in the address, so never send it to other sites.
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    },
  ],
};
export default config;
