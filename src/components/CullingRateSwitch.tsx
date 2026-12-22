import type { CullingRate } from '../lib/metrics';

interface CullingRateSwitchProps {
  className?: string;
  label: string;
  metric: CullingRate;
  onChange: (metric: CullingRate) => void;
}

export function CullingRateSwitch({ className = 'segmented', label, metric, onChange }: CullingRateSwitchProps) {
  return (
    <div className={className} role="group" aria-label={label}>
      <button type="button" aria-pressed={metric === 'pick_rate'}
        title="Share flagged as picked, at any rating" onClick={() => onChange('pick_rate')}>Picks</button>
      <button type="button" aria-pressed={metric === 'rated_3_plus_rate'}
        title="Share rated at least 3★, with any flag" onClick={() => onChange('rated_3_plus_rate')}>3★+</button>
    </div>
  );
}
