import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, BookmarkPlus, Trash2 } from 'lucide-react';
import { filterKey, readSelectionFilters } from '../lib/urlState';
import { SELECTION_NAME_LENGTH } from '../lib/workspaceStore';
import type { GlobalFilters, SavedSelection } from '../types/photo';
import { FilterSelectionModal } from './FilterSelectionModal';
import { selectionScope } from './filterDescriptions';
import { SavedFilterSelect } from './SavedFilterSelect';
import './SavedFiltersDialog.css';

type Change = (current: SavedSelection[]) => SavedSelection[];

interface Props {
  selections: SavedSelection[];
  currentFilters: GlobalFilters;
  onUpdate: (change: Change, target: SavedSelection | undefined, onError: (message: string) => void) => Promise<boolean>;
  onApply: (filters: GlobalFilters) => void;
  onClose: () => void;
}

type Edit =
  | { type: 'rename'; target: SavedSelection }
  | { type: 'replace'; target: SavedSelection; filterKey: string }
  | { type: 'remove'; target: SavedSelection };

function validateName(name: string, all: SavedSelection[], exceptId?: string) {
  if (!name || name.length > SELECTION_NAME_LENGTH || /[\p{Cc}\p{Cs}]/u.test(name)) {
    throw new Error(`Enter a name of 1 to ${SELECTION_NAME_LENGTH} characters.`);
  }
  if (all.some(item => item.id !== exceptId && item.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('A saved filter already uses this name.');
  }
}

export function SavedFiltersDialog({ selections, currentFilters, onUpdate, onApply, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const editInput = useRef<HTMLInputElement>(null);
  const editPrompt = useRef<HTMLParagraphElement>(null);
  const manage = useRef<HTMLElement>(null);
  const nameId = useId();
  const renameId = useId();
  const selectionId = useId();
  const [name, setName] = useState('');
  const [rename, setRename] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [chosenId, setChosenId] = useState('');
  const [edit, setEdit] = useState<Edit>();
  const selected = selections.find(selection => selection.id === chosenId) ?? selections.at(-1);
  const selectedIndex = selections.findIndex(item => item.id === selected?.id);
  const editTarget = edit && selections.find(selection => selection.id === edit.target.id);
  const editChanged = edit && editTarget &&
    (editTarget.name !== edit.target.name || editTarget.filterKey !== edit.target.filterKey);
  const selectedFilters = selected ? readSelectionFilters(selected.filterKey) : null;
  const currentKey = filterKey(currentFilters);

  useEffect(() => {
    if (edit?.type === 'rename') {
      editInput.current?.focus();
      editInput.current?.select();
    } else if (edit) editPrompt.current?.focus();
  }, [edit]);

  useEffect(() => {
    if (!edit || editTarget || saving) return;
    setEdit(undefined);
    setNotice('');
    setError(`“${edit.target.name}” was removed in another tab.`);
    requestAnimationFrame(() => {
      (manage.current ?? nameInput.current)?.focus();
    });
  }, [edit, editTarget, saving]);

  function clearStatus() {
    setNotice('');
    setError('');
  }

  async function update(change: Change, message: string, target?: SavedSelection) {
    setSaving(true);
    clearStatus();
    try {
      const saved = await onUpdate(change, target, setError);
      if (saved) setNotice(message);
      return saved;
    } finally {
      setSaving(false);
    }
  }

  function finishEdit() {
    setEdit(undefined);
    requestAnimationFrame(() => {
      (manage.current ?? nameInput.current)?.focus();
    });
  }

  async function saveSelection() {
    const title = name.trim();
    if (!title || saving || edit) return;
    if (!readSelectionFilters(currentKey)) {
      setError('Some current filters could not be saved. Review the filters and try again.');
      return;
    }
    const selection = { id: crypto.randomUUID(), name: title, filterKey: currentKey };
    if (await update(current => {
      validateName(title, current);
      return [...current, selection];
    }, `Saved ${title}.`)) {
      setChosenId(selection.id);
      setName('');
    }
  }

  function startEdit(next: Edit) {
    setChosenId(next.target.id);
    setRename(next.target.name);
    setEdit(next);
    clearStatus();
  }

  async function confirmEdit() {
    if (!edit || !editTarget || editChanged || saving) return;
    const { target, type } = edit;
    if (type === 'remove') {
      if (await update(current => current.filter(item => item.id !== target.id), `Removed ${target.name}.`, target)) {
        const adjacent = selections[selectedIndex + 1] ?? selections[selectedIndex - 1];
        setChosenId(adjacent?.id ?? '');
        setEdit(undefined);
        requestAnimationFrame(() => {
          if (adjacent) document.getElementById(selectionId)?.focus();
          else nameInput.current?.focus();
        });
      }
      return;
    }

    const title = rename.trim();
    if (type === 'rename' && !title) return;
    if (await update(current => {
      if (type === 'rename') validateName(title, current, target.id);
      return current.map(item => item.id !== target.id ? item
        : type === 'rename' ? { ...item, name: title } : { ...item, filterKey: edit.filterKey });
    }, type === 'rename' ? `Renamed to ${title}.` : `Replaced filters for ${target.name}.`, target)) finishEdit();
  }

  async function move(target: SavedSelection, direction: -1 | 1) {
    const anchor = selections[selectedIndex + direction];
    if (!anchor || saving) return;
    setChosenId(target.id);
    await update(current => {
      const index = current.findIndex(item => item.id === target.id);
      const neighbor = index + direction;
      if (index < 0 || current[neighbor]?.id !== anchor.id) {
        throw new Error('The saved filter order changed in another tab. Review it and try again.');
      }
      const order = [...current];
      [order[index], order[neighbor]] = [order[neighbor], order[index]];
      return order;
    }, `Moved ${target.name} ${direction === -1 ? 'up' : 'down'}.`, target);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) manage.current?.focus();
    });
  }

  const currentSelection = edit?.type === 'replace' ? readSelectionFilters(edit.filterKey) : null;
  return (
    <FilterSelectionModal dialog={dialog} title="Saved filters" className="saved-filters-dialog" busy={saving} onClose={onClose}>
      {selected ? (
        <>
          <div className="saved-filter-load">
            <div className="form-group">
              <label htmlFor={selectionId}>Load saved filters</label>
              <SavedFilterSelect id={selectionId} selections={selections} value={selected.id} disabled={saving}
                onChange={id => { setChosenId(id); setEdit(undefined); clearStatus(); }} />
            </div>
            <button type="button" className="btn" disabled={saving || !selectedFilters || Boolean(edit)} onClick={() => {
              if (!selectedFilters) return;
              dialog.current?.close();
              onApply(selectedFilters);
            }}>Apply filters</button>
          </div>
          {selectedFilters && <p className="saved-filter-scope">{selectionScope(selectedFilters)}</p>}
        </>
      ) : <p>No saved filters yet.</p>}
      {selected && (
        <details className="saved-filter-manage" onToggle={event => {
          if (event.currentTarget.open) return;
          setEdit(undefined);
          clearStatus();
        }}>
          <summary ref={manage} aria-disabled={saving || undefined}
            onClick={event => { if (saving) event.preventDefault(); }}>Manage saved filters</summary>
          {!edit && (
            <div className="saved-filter-tools">
              <button type="button" className="btn btn-sm" disabled={saving}
                onClick={() => startEdit({ type: 'rename', target: selected })}>Rename</button>
              <button type="button" className="btn btn-sm"
                disabled={saving || currentKey === selected.filterKey || !readSelectionFilters(currentKey)}
                onClick={() => startEdit({ type: 'replace', target: selected, filterKey: currentKey })}>
                Replace
              </button>
              <div className="saved-filter-order" role="group" aria-label="Order and remove">
                <button type="button" className="btn btn-ghost btn-sm" disabled={saving || selectedIndex === 0}
                  aria-label="Move saved filter up" title="Move up" onClick={() => void move(selected, -1)}>
                  <ArrowUp size={15} aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={saving || selectedIndex === selections.length - 1}
                  aria-label="Move saved filter down" title="Move down" onClick={() => void move(selected, 1)}>
                  <ArrowDown size={15} aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={saving}
                  aria-label="Remove saved filters" title="Remove"
                  onClick={() => startEdit({ type: 'remove', target: selected })}>
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
          {edit && (
            <form className="saved-filter-edit" onSubmit={event => { event.preventDefault(); void confirmEdit(); }}>
              {edit.type === 'rename' ? (
                <div className="form-group">
                  <label htmlFor={renameId}>New name</label>
                  <input ref={editInput} id={renameId} value={rename} maxLength={SELECTION_NAME_LENGTH} readOnly={saving}
                    onChange={event => { setRename(event.target.value); clearStatus(); }} />
                </div>
              ) : (
                <p ref={editPrompt} tabIndex={-1}>
                  {edit.type === 'remove' ? `Remove “${edit.target.name}” from saved filters?`
                    : `Replace the filters in “${edit.target.name}” with ${currentSelection ? selectionScope(currentSelection) : 'the current filters'}?`}
                </p>
              )}
              <div className="saved-filter-tools">
                <button type="button" className="btn btn-sm" disabled={saving} onClick={() => {
                  finishEdit();
                  clearStatus();
                }}>Cancel</button>
                <button type="submit" className={edit.type === 'remove' ? 'btn btn-danger-ghost btn-sm' : 'btn btn-primary btn-sm'}
                  disabled={saving || !editTarget || editChanged ||
                    (edit.type === 'rename' && (!rename.trim() || rename.trim() === edit.target.name))}>
                  {edit.type === 'rename' ? 'Save name' : edit.type === 'replace' ? 'Replace filters' : 'Remove'}
                </button>
              </div>
            </form>
          )}
        </details>
      )}
      {!edit && (
        <form className="selection-save" onSubmit={event => { event.preventDefault(); void saveSelection(); }}>
          <div className="form-group">
            <label htmlFor={nameId}>Name for current filters</label>
            <input ref={nameInput} id={nameId} type="text" maxLength={SELECTION_NAME_LENGTH} value={name}
              readOnly={saving} onChange={event => { setName(event.target.value); clearStatus(); }} />
          </div>
          <button className="btn btn-primary" type="submit" disabled={saving || !name.trim()}>
            <BookmarkPlus size={16} aria-hidden="true" /> Save current filters
          </button>
        </form>
      )}
      {notice && <p className="saved-filter-status" role="status">{notice}</p>}
      {(editChanged || error) && <p className="saved-filter-status error-banner" role="alert">
        {editChanged ? `“${edit.target.name}” changed in another tab. Review it before retrying.` : error}
      </p>}
    </FilterSelectionModal>
  );
}
