import { DashboardSelect } from './DashboardSelect';
import { ChartPicker } from './ChartPicker';

interface Props {
  label?: string;
  minimum?: number;
  scatter?: boolean;
  onChart?: boolean;
  onChange: (minimum: number) => void;
}

export function thresholdChoices(minimum = 1) {
  return [...new Set([1, 50, 100, minimum])].sort((a, b) => a - b)
    .map(size => ({ value: String(size), label: size === 1 ? 'None' : `${size.toLocaleString()}+` }));
}

export function ThresholdSelect({ label, minimum = 1, scatter, onChart, onChange }: Props) {
  const title = scatter ? 'Require this many matching items per group before ranking'
    : "Require this many matching observations in each rate's denominator before ranking groups";
  const choices = thresholdChoices(minimum);
  if (onChart) {
    return (
      <ChartPicker className="chart-minimum" label={label ?? 'Minimum group size'} prefix="Min: "
        title={title} choices={choices} value={String(minimum)} onSelect={value => onChange(Number(value))} />
    );
  }
  return (
    <label className="filter-toggle threshold-select">
      <span>Threshold</span>
      <DashboardSelect className="select" aria-label={label ?? 'Threshold'} value={minimum} title={title}
        onChange={event => onChange(Number(event.target.value))}>
        {choices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </DashboardSelect>
    </label>
  );
}
