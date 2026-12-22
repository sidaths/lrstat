import { ChevronDown } from 'lucide-react';
import type { SavedSelection } from '../types/photo';

interface Props {
  id: string;
  selections: SavedSelection[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}

export function SavedFilterSelect({ id, selections, value, onChange, disabled }: Props) {
  return (
    <div className="saved-filter-select">
      <select id={id} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
        {selections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <ChevronDown size={16} aria-hidden="true" focusable="false" />
    </div>
  );
}
