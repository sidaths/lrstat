import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readBuildVersion } from './scripts/build-version.mjs';

export default defineConfig({
  define: { __LRSTAT_BUILD__: JSON.stringify(readBuildVersion()) },
  plugins: [react()],
  build: {
    target: 'esnext',
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Keep large libraries cacheable across changes to the app. Limit
          // charts and icons to what the welcome screen actually imports.
          groups: [
            { name: 'vendor-react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'vendor-echarts', test: /[\\/]node_modules[\\/](echarts|zrender)[\\/]/, tags: ['$initial'] },
            { name: 'vendor-icons', test: /[\\/]node_modules[\\/]lucide-react[\\/]/, tags: ['$initial'] },
            { name: 'vendor-maplibre', test: /[\\/]node_modules[\\/]maplibre-gl[\\/]/ },
            // Group the lazy entry with its dependencies, including Arrow
            // and the two worker URLs. Only the selected worker is fetched.
            { name: 'vendor-duckdb', test: /[\\/]src[\\/]lib[\\/]duckdbBrowser\.ts$/ },
          ],
        },
      },
    },
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['@journeyapps/wa-sqlite', '@duckdb/duckdb-wasm'],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
