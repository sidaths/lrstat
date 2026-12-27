import { useEffect, useMemo, useState } from 'react';
import type { GlobalFilters } from '../../types/photo';

export interface DashboardQueryStatus {
  loading: boolean;
  failed: boolean;
}

export function useDashboardQuery<T>(
  filters: GlobalFilters,
  load: (filters: GlobalFilters) => Promise<T>,
  enabled = true,
) {
  const request = useMemo(() => ({ filters, load, enabled }), [filters, load, enabled]);
  const [result, setResult] = useState<
    { request: typeof request } & ({ data: T; failed: false } | { failed: true })
  >();

  useEffect(() => {
    if (!request.enabled) return;
    let cancelled = false;
    async function run() {
      try {
        const data = await request.load(request.filters);
        if (!cancelled) setResult({ request, data, failed: false });
      } catch {
        if (!cancelled) setResult({ request, failed: true });
      }
    }
    void run();
    return () => { cancelled = true; };
  }, [request]);

  // Catalog revisions remount the dashboard. Match each selection during
  // render, before its effect has started, and ignore superseded requests.
  const current = result?.request === request ? result : undefined;
  return {
    data: current?.failed === false ? current.data : undefined,
    loading: enabled && !current,
    failed: current?.failed ?? false,
  };
}
