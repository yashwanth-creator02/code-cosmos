import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      // Extension modules import `vscode`; unit tests run in plain Node, so
      // point it at a minimal stub.
      vscode: path.resolve(__dirname, 'tests/vscode-stub.ts'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
  },
});
