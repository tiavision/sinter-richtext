import { defineConfig } from 'vitest/config';

// The tests run against the sinter and sinter-markdown installed from npm (devDependencies).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    // the browser tests, each in a page of its own: a few at once, for most of their time is spent waiting
    maxConcurrency: 3,
    env: { SINTER_STRICT: '' },
  },
});
