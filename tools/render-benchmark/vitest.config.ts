import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The optional real-render test spawns Chromium; give it room on shared CI machines.
    testTimeout: 180_000,
    hookTimeout: 120_000,
  },
});
