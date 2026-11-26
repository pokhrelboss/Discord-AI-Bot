import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
  },
  resolve: {
    alias: {
      '@discord-ai/security': path.resolve(import.meta.dirname, './packages/security/src/index.ts'),
      '@discord-ai/ai': path.resolve(import.meta.dirname, './packages/ai/src/index.ts'),
      '@discord-ai/integrations': path.resolve(import.meta.dirname, './packages/integrations/src/index.ts'),
      '@discord-ai/shared': path.resolve(import.meta.dirname, './packages/shared/src/index.ts'),
      '@discord-ai/discord': path.resolve(import.meta.dirname, './packages/discord/src/index.ts'),
      '@discord-ai/db': path.resolve(import.meta.dirname, './packages/db/src/index.ts'),
    },
  },
});
