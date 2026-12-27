import { useId, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { developToolLabel } from '../lib/developToolLabels';
import { isMaskTool } from '../lib/developToolSelection';
import { FilterSelectionModal } from './FilterSelectionModal';

interface Props {
  selected: readonly string[];
  tools?: readonly string[];
  failed: boolean;
  onChange: (keys: readonly string[]) => void;
}

export function DevelopToolPicker(props: Props) {
  const { selected } = props;
  const id = useId();
  const [open, setOpen] = useState(false);
  const summary = selected.length > 2 ? `${selected.length} tools selected`
    : selected.length ? selected.map(developToolLabel).join(', ') : 'All tools';
  return (
    <div className="form-group explorer-setting-row">
      <label htmlFor={id}>Tools</label>
      <div className="sfd-box ssd-box">
        <button id={id} type="button" className="sfd-trigger ssd-trigger"
          aria-label={`Develop tools: ${summary}`} aria-haspopup="dialog" aria-expanded={open}
          onClick={() => setOpen(true)}>
          <span className="sfd-trigger-label" title={selected.length > 2 ? selected.map(developToolLabel).join(', ') : undefined}>
            {summary}
          </span>
          <span className="sfd-chevron ssd-chevron" aria-hidden="true"><ChevronDown size={14} /></span>
        </button>
      </div>
      {open && <ToolDialog {...props} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ToolDialog({ selected, tools, failed, onChange, onClose }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(selected);
  const [search, setSearch] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const options = [...new Set([...(tools ?? []), ...selected, ...draft])].map(key => ({
    key,
    label: key === 'masking' ? 'All masking operations' : developToolLabel(key),
  })).filter(({ key, label }) => {
    if (onlySelected && !draft.includes(key)) return false;
    const scope = key.startsWith('local_') || isMaskTool(key) || key === 'masking' ? '' : 'global';
    const searchable = `${label.toLowerCase()} ${key} ${scope}`;
    return tokens.every(token => searchable.includes(token));
  })
    .sort((a, b) => a.label.localeCompare(b.label));
  const groups = [
    { label: 'Global adjustments', options: options.filter(({ key }) => key !== 'masking' && !isMaskTool(key) && !key.startsWith('local_')) },
    { label: 'Local adjustments', options: options.filter(({ key }) => key.startsWith('local_')) },
    { label: 'Masks', options: options.filter(({ key }) => key === 'masking' || isMaskTool(key)) },
  ];

  function toggle(key: string) {
    setDraft(current => {
      if (current.includes(key)) return current.filter(tool => tool !== key);
      // The family and its subtypes describe the same recorded actions.
      const keep = key === 'masking' ? current.filter(tool => !isMaskTool(tool))
        : isMaskTool(key) ? current.filter(tool => tool !== 'masking') : current;
      return [...keep, key];
    });
  }

  function apply() {
    // Only a new selection should replace a manually chosen breakdown.
    if (draft.length !== selected.length || draft.some(key => !selected.includes(key))) onChange(draft);
    dialog.current?.close();
  }

  return (
    <FilterSelectionModal dialog={dialog} title="Develop tools" className="develop-tool-dialog" onClose={onClose}>
      <div className="develop-tool-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Search tools" placeholder="Search tools…" value={search}
          autoFocus={window.matchMedia('(pointer: fine)').matches} onChange={event => setSearch(event.target.value)} />
      </div>
      <div className="develop-tool-list">
        {failed && <p role="alert">Unable to load Develop tools.</p>}
        {!options.length && !failed && <p role="status">{onlySelected && !draft.length ? 'No selected tools'
          : tools === undefined ? 'Loading tools…' : tokens.length ? 'No matching tools' : 'No recorded tools'}</p>}
        {groups.filter(group => group.options.length).map(group => (
          <fieldset key={group.label}>
            <legend>{group.label}</legend>
            {group.options.map(({ key, label }) => (
              <label key={key} className="develop-tool-option">
                <input type="checkbox" checked={draft.includes(key)} onChange={() => toggle(key)} />
                <span>{label}{key === 'masking' && <small>Replaces individual mask types</small>}</span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <div className="develop-tool-footer">
        <button type="button" className="btn btn-ghost develop-tool-selected" aria-pressed={onlySelected}
          disabled={!draft.length && !onlySelected}
          onClick={() => { setSearch(''); setOnlySelected(!onlySelected); }}>
          Selected ({draft.length})
        </button>
        <button type="button" className="btn btn-ghost" disabled={!draft.length}
          onClick={() => { setDraft([]); setSearch(''); setOnlySelected(false); }}>All tools</button>
        <button type="button" className="btn btn-primary" onClick={apply}>Apply</button>
      </div>
    </FilterSelectionModal>
  );
}
