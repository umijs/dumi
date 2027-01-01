import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Render workspace components with the same React instance as the test renderer.
  resolve: { dedupe: ['react', 'react-dom'] },
  test: {
    sequence: {
      hooks: 'parallel',
    },
    poolOptions: {
      forks: {
        singleFork: true,
      },
    },
    globals: true,
    testTimeout: 15000,
    alias: [
      { find: '@', replacement: path.join(__dirname, 'src') },
      // Resolve the package before jsdom's import analysis applies vi.mock.
      { find: /^dumi$/, replacement: path.join(__dirname, 'src/index.ts') },
      // Resolve the same previewer from root tests and the mobile workspace.
      {
        find: /^dumi\/theme-default\/builtins\/Previewer$/,
        replacement: path.join(
          __dirname,
          'src/client/theme-default/builtins/Previewer/index.tsx',
        ),
      },
    ],
    poolMatchGlobs: [['**/__tests__/**/*.fork.test.*', 'forks']],
  },
});
