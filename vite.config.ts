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
          includeDependenciesRecursively: false,
          groups: [
            { name: 'vendor-echarts', test: /[\\/]node_modules[\\/](echarts|zrender)[\\/]/ },
            { name: 'vendor-maplibre', test: /[\\/]node_modules[\\/]maplibre-gl[\\/]/ },
            { name: 'vendor-duckdb', test: /[\\/]node_modules[\\/]@duckdb[\\/]duckdb-wasm[\\/]/ },
            { name: 'vendor-arrow', test: /[\\/]node_modules[\\/](apache-arrow|flatbuffers|tslib)[\\/]/ },
            { name: 'vendor-react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'vendor-icons', test: /[\\/]node_modules[\\/]lucide-react[\\/]/ },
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
