import { vi } from 'vitest';
import topology from 'world-atlas/countries-10m.json?raw';
import atlasUrl from 'world-atlas/countries-10m.json?url';
import { preloadCountryLookup } from '../geoLookup';

// Vitest runs without Vite's HTTP server. Serve the real bundled file just
// for the lookup, leaving DuckDB and other fetches in the suite untouched.
export async function preloadTestCountryLookup() {
  const fetchAtlas = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    if (url !== atlasUrl) throw new Error('Unexpected atlas URL');
    return new Response(topology);
  });
  try {
    await preloadCountryLookup();
  } finally {
    fetchAtlas.mockRestore();
  }
}
