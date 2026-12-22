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
      <button type="button" aria-pressed={value === count} onClick={() => onChange(count)}>Count</button>
      <button type="button" aria-pressed={value === share} onClick={() => onChange(share)}>100%</button>
    </div>
  );
}
