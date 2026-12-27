import type { SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import './DashboardSelect.css';

export function DashboardSelect({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="dashboard-select">
      <select {...props}>{children}</select>
      <ChevronDown size={14} aria-hidden="true" />
    </span>
  );
}
