import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative Pfade, damit der gebaute Ordner `dist` auch in einem Unterverzeichnis läuft.
  base: './',
  build: { chunkSizeWarningLimit: 1000 },
  test: { globals: true, testTimeout: 30000 },
});
