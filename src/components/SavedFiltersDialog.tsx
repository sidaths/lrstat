import { useId, useRef, useState } from 'react';
import { BookmarkPlus, Trash2 } from 'lucide-react';
import { filterKey, readSelectionFilters } from '../lib/urlState';
import { SELECTION_NAME_LENGTH } from '../lib/workspaceStore';
import type { GlobalFilters, SavedSelection } from '../types/photo';
import { FilterSelectionModal } from './FilterSelectionModal';
import { SavedFilterSelect } from './SavedFilterSelect';

interface Props {
  selections: SavedSelection[];
  currentFilters: GlobalFilters;
  onUpdate: (change: (current: SavedSelection[]) => SavedSelection[], target?: SavedSelection) => Promise<boolean>;
  onApply: (filters: GlobalFilters) => void;
  onClose: () => void;
}

export function SavedFiltersDialog({ selections, currentFilters, onUpdate, onApply, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const selectionId = useId();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [chosenId, setChosenId] = useState('');
  const selected = selections.find(selection => selection.id === chosenId) ?? selections.at(-1);
  const selectedFilters = selected ? readSelectionFilters(selected.filterKey) : null;

  async function saveSelection() {
    const title = name.trim();
    if (!title || saving) return;
    const currentKey = filterKey(currentFilters);
    if (!readSelectionFilters(currentKey)) {
      setStatus('Some current filters could not be saved. Review the filters and try again.');
      return;
    }
    const selection = { id: crypto.randomUUID(), name: title, filterKey: currentKey };
    setSaving(true);
    setStatus('');
    try {
      if (await onUpdate(current => [...current, selection])) {
        setChosenId(selection.id);
        setName('');
        setStatus(`Saved ${title}.`);
      }
    } finally {
      setSaving(false);
    }
  }

  async function removeSelection(selection: SavedSelection) {
    if (saving || !window.confirm(`Remove “${selection.name}” from saved filters?`)) return;
    setSaving(true);
    setStatus('');
    try {
      if (await onUpdate(current => current.filter(item => item.id !== selection.id), selection)) {
        setChosenId('');
        setStatus(`Removed ${selection.name}.`);
        nameInput.current?.focus();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <FilterSelectionModal dialog={dialog} title="Saved filters" className="saved-filters-dialog" onClose={onClose}>
      {selected ? (
        <div className="saved-filter-load">
          <div className="form-group">
            <label htmlFor={selectionId}>Load saved filters</label>
            <SavedFilterSelect id={selectionId} selections={selections} value={selected.id} disabled={saving}
              onChange={id => { setChosenId(id); setStatus(''); }} />
          </div>
          <div className="selection-slot-actions">
            <button type="button" className="btn" disabled={saving || !selectedFilters} onClick={() => {
              if (!selectedFilters) return;
              dialog.current?.close();
              onApply(selectedFilters);
            }}>Apply filters</button>
            <button type="button" className="btn btn-icon btn-ghost" disabled={saving}
              aria-label="Remove saved filters" title={`Remove ${selected.name}`}
              onClick={() => void removeSelection(selected)}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : <p>No saved filters yet.</p>}
      <form className="selection-save" onSubmit={event => { event.preventDefault(); void saveSelection(); }}>
        <div className="form-group">
          <label htmlFor={nameId}>Name for current filters</label>
          <input ref={nameInput} id={nameId} type="text" maxLength={SELECTION_NAME_LENGTH} value={name}
            readOnly={saving} onChange={event => { setName(event.target.value); setStatus(''); }} />
        </div>
        <button className="btn btn-primary" type="submit" disabled={saving || !name.trim()}>
          <BookmarkPlus size={16} aria-hidden="true" /> Save current filters
        </button>
      </form>
      {status && <p className="saved-filter-status" role="status">{status}</p>}
    </FilterSelectionModal>
  );
}
