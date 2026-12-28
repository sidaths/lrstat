export const STACK_SCALE_LABELS = { count: 'Count', share: '100%' } as const;

interface DashboardScaleSwitchProps<Scale extends string> {
  label: string;
  value: Scale;
  count: Scale;
  share: Scale;
  onChange: (scale: Scale) => void;
}

export function DashboardScaleSwitch<Scale extends string>({
  label, value, count, share, onChange,
}: DashboardScaleSwitchProps<Scale>) {
  return (
    <div className="explorer-mode" role="group" aria-label={label}>
      <button type="button" aria-pressed={value === count} onClick={() => onChange(count)}>{STACK_SCALE_LABELS.count}</button>
      <button type="button" aria-pressed={value === share} onClick={() => onChange(share)}>{STACK_SCALE_LABELS.share}</button>
    </div>
  );
}
