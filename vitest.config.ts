import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const alias = { '@': path.resolve(path.dirname(fileURLToPath(import.meta.url))) };

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          // Offline guard (D-21): a started worker or default deps must never reach OpenRouteService with
          // the developer's real key from .env (dotenv does not override a value that is already set).
          env: { ORS_API_KEY: '' },
          globalSetup: ['tests/setup/integration-global.ts'],
          fileParallelism: false,
          testTimeout: 60000,
          hookTimeout: 60000,
        },
      },
    ],
  },
});
