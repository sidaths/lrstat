interface Props {
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export const EXCLUDE_UNRATED_LABEL = 'Exclude Unrated';
export const EXCLUDE_UNRATED_SHORT_LABEL = 'Exc. Unrated';
const explanation = 'Exclude unrated entries from this chart';

export function ExcludeUnratedToggle({ checked, onChange }: Props) {
  return (
    <label className="filter-toggle" title={explanation}>
      <input type="checkbox" title={explanation} checked={checked}
        onChange={event => onChange(event.target.checked)} />
      <span>{EXCLUDE_UNRATED_SHORT_LABEL}</span>
    </label>
  );
}
