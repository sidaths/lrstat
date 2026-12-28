import { activeCardFilterGroups } from '../lib/cardFilters';
import { CardFilters, useCardFilters } from './CardFilters';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { DashboardSelect } from './DashboardSelect';
import { DASHBOARD_NAME_LENGTH, dashboardNameError } from '../lib/dashboards';
import type { Dashboard, ExplorerChartConfig, GlobalFilters, SavedChart } from '../types/photo';

const CREATE = '@create';

export type DashboardDestination = { boardId: string } | { name: string };
export type SaveDashboardChart = (destination: DashboardDestination, chart: SavedChart) => Promise<boolean>;
export type CreateDashboardForChart = (
  chart: SavedChart, trigger: HTMLElement | undefined, onSaved: (board: Dashboard) => void,
) => void;

export function newDashboardChartId(): string {
  return `chart-${crypto.getRandomValues(new Uint32Array(2)).join('-')}`;
}

export function newDashboardChart(title: string, config: ExplorerChartConfig): SavedChart {
  return {
    id: newDashboardChartId(),
    title,
    config,
    width: 'half',
    height: 'half',
    createdAt: new Date().toISOString(),
  };
}

export function useDashboardDestination(dashboards: readonly Dashboard[], preferredBoardId?: string) {
  const initialId = dashboards.find(board => board.id === preferredBoardId)?.id ?? dashboards[0]?.id ?? CREATE;
  const [selected, setSelected] = useState<string | null>(initialId);
  const [name, setName] = useState('');
  const boardId = selected ?? initialId;
  const board = dashboards.find(candidate => candidate.id === boardId);
  const create = boardId === CREATE;
  const missing = !create && !board;
  const trimmedName = name.trim();
  const nameError = create && name.length > 0 ? dashboardNameError(name, dashboards) : undefined;
  const destination: DashboardDestination | undefined = create
    ? trimmedName && !nameError ? { name: trimmedName } : undefined
    : board ? { boardId } : undefined;

  useEffect(() => {
    if (selected === null) setSelected(initialId);
  }, [selected, initialId]);

  return {
    boardId, destination, create, missing, name, setName, setSelected, nameError,
    label: create ? trimmedName : board?.name,
    resetAfterCreation: () => { setName(''); setSelected(null); },
  };
}

export function DashboardDestinationFields({
  dashboards,
  picker,
  disabled,
  label = 'Dashboard',
}: {
  dashboards: readonly Dashboard[];
  picker: ReturnType<typeof useDashboardDestination>;
  disabled?: boolean;
  label?: string;
}) {
  const selectId = useId();
  const nameId = useId();
  const errorId = useId();

  return (
    <div className="dashboard-destination">
      <div className="form-group">
        <label htmlFor={selectId}>{label}</label>
        <DashboardSelect id={selectId} value={picker.boardId} disabled={disabled}
          onChange={event => picker.setSelected(event.target.value)}>
          {picker.missing && <option value={picker.boardId} disabled>Dashboard removed</option>}
          {dashboards.map(board => <option key={board.id} value={board.id}>{board.name}</option>)}
          <option value={CREATE}>Create dashboard…</option>
        </DashboardSelect>
      </div>
      {picker.create && (
        <div className="form-group">
          <label htmlFor={nameId}>Dashboard name</label>
          <input id={nameId} type="text" required value={picker.name} disabled={disabled}
            maxLength={DASHBOARD_NAME_LENGTH} aria-invalid={Boolean(picker.nameError)}
            aria-describedby={picker.nameError ? errorId : undefined}
            onChange={event => picker.setName(event.target.value)} />
          {picker.nameError && <small role="alert" id={errorId}>{picker.nameError}</small>}
        </div>
      )}
      {picker.missing && <small role="alert">Choose another dashboard to save this card.</small>}
    </div>
  );
}

export function DashboardActionDialog({
  title, busy, onDismiss, children, trigger, className = '', initialFocus,
}: {
  title: string;
  busy: boolean;
  onDismiss: () => void;
  children: ReactNode;
  trigger?: HTMLElement;
  className?: string;
  initialFocus?: RefObject<HTMLElement | null>;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const downOutside = useRef(false);
  const previousFocus = useRef<Element>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    if (!el.open) {
      previousFocus.current = document.activeElement;
      el.showModal();
      initialFocus?.current?.focus();
    }
    return () => {
      requestAnimationFrame(() => {
        const invoker = trigger ?? previousFocus.current;
        if (invoker instanceof HTMLElement && invoker.isConnected && !el.isConnected &&
            (document.activeElement === document.body || document.activeElement === previousFocus.current)) {
          // A resize can move Add to dashboard between the direct and compact
          // controls while this dialog owns focus.
          const replacement = invoker.hidden && invoker.closest('.chart-actions')?.querySelector<HTMLButtonElement>(
            '.chart-actions-trigger:not([hidden]), .chart-action-direct[aria-haspopup="dialog"]:not([hidden]):enabled',
          );
          (replacement || invoker).focus({ preventScroll: !replacement });
        }
      });
    };
  }, [trigger, initialFocus]);
  useEffect(() => {
    if (busy) return;
    window.addEventListener('popstate', onDismiss);
    window.addEventListener('hashchange', onDismiss);
    return () => {
      window.removeEventListener('popstate', onDismiss);
      window.removeEventListener('hashchange', onDismiss);
    };
  }, [busy, onDismiss]);

  return (
    <dialog ref={dialog} className={`import-dialog dashboard-action-dialog ${className}`} aria-labelledby={heading}
      {...({ closedby: busy ? 'none' : 'any' } as Record<string, string>)}
      onClose={onDismiss} onCancel={event => {
        event.preventDefault();
        if (!busy) onDismiss();
      }}
      onPointerDown={event => {
        downOutside.current = !('closedBy' in HTMLDialogElement.prototype) &&
          event.target === event.currentTarget && !pointerWithinDialog(event.currentTarget, event.clientX, event.clientY);
      }}
      onPointerUp={event => {
        if (downOutside.current && !busy && !pointerWithinDialog(event.currentTarget, event.clientX, event.clientY)) {
          onDismiss();
        }
        downOutside.current = false;
      }}>
      <div className="dialog-body">
        <div className="dialog-header">
          <h2 id={heading}>{title}</h2>
          <button type="button" className="btn btn-ghost" aria-label="Close dialog" disabled={busy}
            onClick={onDismiss}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function pointerWithinDialog(dialog: HTMLDialogElement, x: number, y: number) {
  const rect = dialog.getBoundingClientRect();
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

export function AddChartToDashboardDialog({
  draft, dashboards, filters, preferredBoardId, onSaveChart, onCreateDashboard, onDismiss,
}: {
  draft: { title: string; config: ExplorerChartConfig; trigger?: HTMLElement };
  dashboards: readonly Dashboard[];
  filters: GlobalFilters;
  preferredBoardId?: string;
  onSaveChart: SaveDashboardChart;
  onCreateDashboard: CreateDashboardForChart;
  onDismiss: () => void;
}) {
  const picker = useDashboardDestination(dashboards, preferredBoardId);
  const firstSave = dashboards.length === 0;
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [title, setTitle] = useState(draft.title);
  const { key: fixedFilterKey, setKey, fixed } = useCardFilters(filters);
  const makeChart = () => ({ ...newDashboardChart(title.trim(), draft.config), fixedFilterKey });
  const titleId = useId();

  return (
    <DashboardActionDialog title="Add to dashboard" busy={saving} onDismiss={onDismiss} trigger={draft.trigger}>
      <form className="dashboard-action-form" onSubmit={async event => {
        event.preventDefault();
        if (saving || !title.trim()) return;
        if (firstSave) {
          const trigger = (event.nativeEvent as SubmitEvent).submitter;
          onCreateDashboard(makeChart(),
            trigger instanceof HTMLElement ? trigger : undefined, onDismiss);
          return;
        }
        if (!picker.destination) return;
        setSaving(true);
        setFailed(false);
        const saved = await onSaveChart(picker.destination, makeChart());
        setSaving(false);
        if (saved) onDismiss();
        else setFailed(true);
      }}>
        <div className="form-group">
          <label htmlFor={titleId}>Card title</label>
          <input id={titleId} type="text" value={title} required disabled={saving}
            onChange={event => setTitle(event.target.value)} />
        </div>
        {(fixed || activeCardFilterGroups(filters).length > 0) &&
          <CardFilters global={filters} fixed={fixed} onChange={setKey} />}
        {!firstSave && <DashboardDestinationFields dashboards={dashboards} picker={picker} disabled={saving} />}
        {failed && !picker.missing && <small role="alert">Couldn’t add the card. Try again or choose another dashboard.</small>}
        <button type="submit" className="btn btn-primary"
          disabled={saving || !title.trim() || (!firstSave && !picker.destination)}>
          {firstSave ? 'Create dashboard…' : 'Add card'}
        </button>
      </form>
    </DashboardActionDialog>
  );
}
