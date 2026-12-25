import type { ComponentPropsWithoutRef } from 'react';
import type { DashboardQueryStatus } from './useDashboardQuery';

type KpiProps = ComponentPropsWithoutRef<'span'> & { query: DashboardQueryStatus };

export function KpiValue({ query, children, ...props }: KpiProps) {
  return <span {...props} className="kpi-value">{query.loading || query.failed ? '—' : children}</span>;
}

export function KpiDetail({ query, className, children, ...props }: KpiProps) {
  return (
    <span {...props} className={className ? `kpi-sub ${className}` : 'kpi-sub'}>
      {query.loading ? 'Loading…' : query.failed ? 'Unavailable' : children}
    </span>
  );
}
