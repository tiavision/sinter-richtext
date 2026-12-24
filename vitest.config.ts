import { defineConfig } from 'vitest/config';

// The tests run against the sinter and sinter-markdown installed from npm (devDependencies).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    env: { SINTER_STRICT: '' },
  },
});
