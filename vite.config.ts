import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readBuildVersion } from './scripts/build-version.mjs';

// Vite checks each path in DuckDB's prebuilt worker maps. Report the
// missing sources once per worker, without disabling source maps or
// changing how Vite validates paths.
const duckdbWorkerWarnings: Plugin = {
  name: 'lrstat:duckdb-worker-warnings',
  apply: 'serve',
  configResolved({ logger }) {
    const warnOnce = logger.warnOnce.bind(logger);
    const outside = /[/\\]@duckdb[/\\]+duckdb-wasm[/\\]+dist[/\\]+(duckdb-browser-(?:eh|mvp)\.worker\.js)" points to a source file outside its package:/;
    logger.warnOnce = (message, options) => {
      const worker = outside.exec(message)?.[1];
      warnOnce(worker ? `Sourcemap for ${worker} references files outside its package.` : message, options);
    };
  },
};

export default defineConfig({
  define: { __LRSTAT_BUILD__: JSON.stringify(readBuildVersion()) },
  plugins: [react(), duckdbWorkerWarnings],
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
    // Prebundle tile worker dependencies and the ECharts feature entry.
    // Older caches can otherwise trigger another optimization mid-page.
    include: ['@maplibre/geojson-vt', '@maplibre/vt-pbf', 'echarts/features'],
    exclude: ['@journeyapps/wa-sqlite', '@duckdb/duckdb-wasm'],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
