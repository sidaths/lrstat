import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readBuildVersion } from './scripts/build-version.mjs';

export default defineConfig({
  define: { __LRSTAT_BUILD__: JSON.stringify(readBuildVersion()) },
  plugins: [react()],
  build: {
    target: 'esnext',
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/echarts/') || id.includes('node_modules/zrender/')) {
            return 'vendor-echarts';
          }
          if (id.includes('node_modules/maplibre-gl/')) {
            return 'vendor-maplibre';
          }
          if (id.includes('node_modules/@duckdb/duckdb-wasm/')) {
            return 'vendor-duckdb';
          }
          if (
            id.includes('node_modules/apache-arrow/') ||
            id.includes('node_modules/flatbuffers/') ||
            id.includes('node_modules/tslib/')
          ) {
            return 'vendor-arrow';
          }
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
          return undefined;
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
