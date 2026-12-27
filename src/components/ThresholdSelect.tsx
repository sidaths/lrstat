import { DashboardSelect } from './DashboardSelect';

interface Props {
  label?: string;
  minimum?: number;
  scatter?: boolean;
  onChange: (minimum: number) => void;
}

export function ThresholdSelect({ label = 'Threshold', minimum, scatter, onChange }: Props) {
  const choices = [...new Set([50, 100, ...(minimum && minimum > 1 ? [minimum] : [])])].sort((a, b) => a - b);
  return (
    <label className="filter-toggle threshold-select">
      <span>Threshold</span>
      <DashboardSelect className="select" aria-label={label} value={minimum ?? 1}
        title={scatter ? 'Require this many matching items per group before ranking'
          : "Require this many matching observations in each rate's denominator before ranking groups"}
        onChange={event => onChange(Number(event.target.value))}>
        <option value={1}>None</option>
        {choices.map(size => <option key={size} value={size}>{size.toLocaleString()}+</option>)}
      </DashboardSelect>
    </label>
  );
}
