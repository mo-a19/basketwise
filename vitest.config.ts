import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'core', include: ['packages/core/test/**/*.test.ts'] } },
      { test: { name: 'api', include: ['apps/api/test/**/*.test.ts'], hookTimeout: 60_000, testTimeout: 30_000 } },
      { test: { name: 'extension', include: ['apps/extension/test/**/*.test.ts'] } },
    ],
  },
});