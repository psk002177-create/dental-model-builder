import { defineConfig } from 'vitest/config';

export default defineConfig({
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['manifold-3d'] },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60000 },
});
