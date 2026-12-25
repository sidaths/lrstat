import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Copy, X } from 'lucide-react';
import { DEFAULT_VIEW_LABELS } from '../lib/chartViews';
import { CUSTOM_DASHBOARD_ID, isNamedDashboardId } from '../lib/dashboards';
import { formatViewLinkHash, type NavigationState } from '../lib/urlState';

interface ViewLinkDialogProps {
  state: NavigationState;
  catalogName: string;
  onClose: () => void;
}

function outside(event: PointerEvent<HTMLDialogElement>) {
  const r = event.currentTarget.getBoundingClientRect();
  return event.clientX < r.left || event.clientX > r.right ||
    event.clientY < r.top || event.clientY > r.bottom;
}

export function ViewLinkDialog({ state, catalogName, onClose }: ViewLinkDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const pressedOutside = useRef(false);
  const [includePrivateDetails, setIncludePrivateDetails] = useState(false);
  const [status, setStatus] = useState('');
  // Never forward the page's query string or any unrecognized fragment keys.
  const base = new URL(import.meta.env.BASE_URL, location.href).href;
  const full = base + formatViewLinkHash(state, true);
  const view = base + formatViewLinkHash(state);
  const link = includePrivateDetails ? full : view;
  const viewSwitch = state.tab === 'explorer' ? state.explorer.viewSwitch : undefined;
  const hasCustomViewNames = viewSwitch?.labels.some((label, i) => label !== DEFAULT_VIEW_LABELS[i]);
  const isBoard = state.tab === CUSTOM_DASHBOARD_ID || isNamedDashboardId(state.tab);

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    const close = () => el.close();
    window.addEventListener('popstate', close);
    window.addEventListener('hashchange', close);
    return () => {
      window.removeEventListener('popstate', close);
      window.removeEventListener('hashchange', close);
    };
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      if (input.current?.value === link) setStatus('Link copied');
    } catch {
      if (input.current?.value !== link) return;
      input.current.focus();
      input.current.select();
      setStatus('Copy the selected link manually.');
    }
  }

  return (
    <dialog ref={dialog} className="import-dialog"
      aria-labelledby="view-link-title" aria-describedby="view-link-description"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={e => { pressedOutside.current = !('closedBy' in HTMLDialogElement.prototype) && outside(e); }}
      onPointerUp={e => { if (pressedOutside.current && outside(e)) e.currentTarget.close(); }}>
      <div className="dialog-body">
        <div className="dialog-header">
          <h1 id="view-link-title">Copy view link</h1>
          <button type="button" className="btn btn-ghost" aria-label="Close dialog" onClick={() => dialog.current?.close()}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p id="view-link-description">
          {!state.sample && (
            <>This view uses <span className="view-link-catalog-name">{catalogName}</span>.{' '}</>
          )}
          {state.sample
            ? 'The link shares settings only and opens the sample catalog.'
            : 'The link shares settings only. Recipients use their own catalog.'}
          {' '}Your photos, catalog and workspace stay on this device.
          {isBoard && ' The recipient needs this dashboard in their workspace.'}
        </p>
        {full !== view && (
          <div className="form-group">
            <label className="filter-toggle">
              <input type="checkbox" checked={includePrivateDetails} onChange={event => {
                setIncludePrivateDetails(event.target.checked);
                setStatus('');
              }} />
              {hasCustomViewNames ? 'Include filters, map area and custom view names' : 'Include filters and map area'}
            </label>
            <small>Anyone with the link can read any labels and coordinates you include.</small>
          </div>
        )}
        <div className="form-group">
          <label htmlFor="view-link">View link ({link.length.toLocaleString()} characters)</label>
          <textarea
            ref={input} id="view-link" rows={3} value={link} readOnly spellCheck={false}
            onFocus={e => e.target.select()}
          />
          {link.length > 2000 && <small>Some apps may shorten long links. Check the link after pasting.</small>}
        </div>
        <div className="dialog-header">
          <span role="status">{status || (full !== view && !includePrivateDetails
            ? `This link excludes ${hasCustomViewNames ? 'filters, map area and custom view names' : 'filters and map area'}.`
            : '')}</span>
          <button type="button" className="btn btn-primary" onClick={copy}>
            <Copy size={15} aria-hidden="true" /> Copy link
          </button>
        </div>
      </div>
    </dialog>
  );
}
