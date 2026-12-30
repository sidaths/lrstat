import {
  useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent,
  type ReactNode,
} from 'react';
import {
  ArrowDown, ArrowUp, ChevronDown, Copy, Eye, EyeOff, GripVertical, House, Pencil, Plus, Trash2, Undo2,
} from 'lucide-react';
import {
  copiedDashboardName, createDashboard, createDashboardId, createDashboardNavigation, DASHBOARD_NAME_LENGTH,
  DEFAULT_DASHBOARD_ICON, dashboardNameError, type DashboardAction,
} from '../lib/dashboards';
import { createTemplateCards, DASHBOARD_TEMPLATES } from '../lib/dashboardTemplates';
import type { DashboardPage } from '../lib/dashboardRoutes';
import type { ActiveTab } from '../lib/urlState';
import type { Dashboard, DashboardNavigation, SavedChart } from '../types/photo';
import { DashboardActionDialog } from './DashboardDestination';
import { DASHBOARD_ICONS, DashboardIcon } from './DashboardIcon';
import { DashboardSelect } from './DashboardSelect';
import { FilterSelectionModal } from './FilterSelectionModal';
import { useListReorder } from './useListReorder';
import './DashboardManager.css';

interface Props {
  pages: readonly DashboardPage[];
  dashboards: readonly Dashboard[];
  navigation: DashboardNavigation;
  onUpdate: (action: DashboardAction, onError: (message: string) => void) => Promise<boolean>;
  onOpenDashboard: (tab: ActiveTab) => void;
  onClose: () => void;
  firstChart?: { chart: SavedChart; trigger?: HTMLElement; onSaved: (board: Dashboard) => void };
}

type Move = Extract<DashboardAction, { type: 'move' }>;
type Editor = { type: 'create'; templateId: string } | { type: 'edit'; board: Dashboard };

function RowButton({ label, unavailable, children, onClick }: {
  label: string;
  unavailable?: boolean;
  children: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button type="button" className="btn btn-ghost dashboard-manager-icon" aria-label={label}
      aria-disabled={unavailable || undefined} title={label} onClick={event => { if (!unavailable) onClick(event); }}>
      {children}
    </button>
  );
}

function DashboardIconPicker({ icon, onChange, disabled }: {
  icon: string;
  onChange: (icon: string) => void;
  disabled: boolean;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const selected = DASHBOARD_ICONS.find(([key]) => key === icon);
  const options = selected ? DASHBOARD_ICONS : [[icon, 'Current icon'], ...DASHBOARD_ICONS] as const;
  const label = `Dashboard icon: ${selected?.[1] ?? 'Current icon'}`;

  useLayoutEffect(() => {
    const choices = panel.current;
    const bounds = wrapper.current?.closest('dialog')?.getBoundingClientRect();
    if (!open || !choices || !bounds) return;

    const position = choices.getBoundingClientRect();
    const triggerTop = trigger.current?.getBoundingClientRect().top ?? 0;
    if (position.bottom > bounds.bottom && triggerTop - bounds.top > bounds.bottom - position.top) {
      choices.dataset.above = 'true';
    }
    choices.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  function close() {
    trigger.current?.focus();
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' &&
        event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (!open && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (!open) {
      setOpen(true);
      return;
    }
    const choices = panel.current;
    if (!choices) return;
    const buttons = [...choices.querySelectorAll('button')];
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) {
      choices.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
      return;
    }
    const columns = getComputedStyle(choices).gridTemplateColumns.split(' ').length;
    const column = current % columns;
    const rowStart = current - column;
    let next = current;
    if (event.key === 'ArrowLeft' && column > 0) next = current - 1;
    if (event.key === 'ArrowRight' && column < columns - 1) next = current + 1;
    if (event.key === 'ArrowUp' && rowStart > 0) next = current - columns;
    if (event.key === 'ArrowDown' && rowStart + columns < buttons.length) {
      next = Math.min(current + columns, buttons.length - 1);
    }
    buttons[next]?.focus();
  }

  return (
    <div ref={wrapper} className="dashboard-icon-picker" onKeyDown={onKeyDown}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}>
      <button ref={trigger} type="button" className="btn dashboard-icon-trigger"
        aria-label={label} title={label} aria-expanded={open} aria-controls={open ? panelId : undefined} disabled={disabled}
        onClick={event => {
          event.currentTarget.focus();
          setOpen(value => !value);
        }}>
        <DashboardIcon icon={icon} size={18} />
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        <div ref={panel} id={panelId} className="dashboard-icon-options" role="group" aria-label="Dashboard icons">
          {options.map(([key, title]) => (
            <button key={key} type="button" className="btn btn-ghost" aria-label={title} title={title}
              aria-pressed={key === icon} disabled={disabled}
              onPointerDown={event => {
                // Keep Safari from moving focus out of the picker before its click.
                event.preventDefault();
              }}
              onClick={() => {
                onChange(key);
                close();
              }}>
              <DashboardIcon icon={key} size={18} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function DashboardManager({ pages, dashboards, navigation, onUpdate, onOpenDashboard, onClose, firstChart }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const editorOpener = useRef<HTMLButtonElement>(null);
  const restoreEditorFocus = useRef(false);
  const list = useRef<HTMLOListElement>(null);
  const formId = useId();
  const [editor, setEditor] = useState<Editor | null>(() => firstChart ? { type: 'create', templateId: '' } : null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string>(DEFAULT_DASHBOARD_ICON);
  const [deleting, setDeleting] = useState<Dashboard | null>(null);
  const [status, setStatus] = useState<{ message: string; error?: boolean; announceOnly?: boolean; previousHome?: string }>();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const template = editor?.type === 'create' && DASHBOARD_TEMPLATES.find(item => item.id === editor.templateId);
  const visibleCount = pages.length - navigation.hidden.length;
  const defaults = createDashboardNavigation(dashboards);
  const canReset = !!navigation.hidden.length || navigation.home !== defaults.home ||
    defaults.order.some((id, index) => navigation.order[index] !== id);

  useLayoutEffect(() => {
    if (editor) {
      nameInput.current?.focus();
    } else if (restoreEditorFocus.current) {
      restoreEditorFocus.current = false;
      (editorOpener.current?.isConnected ? editorOpener.current : newButton.current)?.focus();
    }
  }, [editor?.type, editor?.type === 'edit' ? editor.board.id : undefined]);

  async function save(action: DashboardAction, message: string, announceOnly = false) {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setStatus(action.type === 'delete' ? { message: `Deleting “${action.expected?.name ?? 'dashboard'}”…` } : undefined);
    try {
      const saved = await onUpdate(action, error => setStatus({ message: error, error: true }));
      if (saved) {
        const previousHome = action.type === 'visibility' && action.hidden && action.boardId === navigation.home
          ? navigation.home : undefined;
        setStatus({ message, announceOnly, previousHome });
      }
      return saved;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function openEditor(opener: HTMLButtonElement, board?: Dashboard) {
    editorOpener.current = opener;
    setName(board?.name ?? '');
    setIcon(board?.icon ?? DEFAULT_DASHBOARD_ICON);
    setStatus(undefined);
    setDeleting(null);
    setEditor(board ? { type: 'edit', board } : { type: 'create', templateId: '' });
  }

  function closeEditor() {
    restoreEditorFocus.current = true;
    setEditor(null);
  }

  function chooseTemplate(id: string) {
    const next = DASHBOARD_TEMPLATES.find(item => item.id === id);
    if (!name || name === (template && template.name)) setName(next?.name ?? '');
    if (icon === (template ? template.icon : DEFAULT_DASHBOARD_ICON)) setIcon(next?.icon ?? DEFAULT_DASHBOARD_ICON);
    setEditor({ type: 'create', templateId: id });
  }

  async function saveEditor() {
    const title = name.trim();
    if (!editor || nameError || pending.current) return;
    if (editor.type === 'edit') {
      const { board } = editor;
      if (await save({ type: 'edit', boardId: board.id, name: title, icon, expected: board }, `Updated ${title}.`)) {
        closeEditor();
      }
      return;
    }
    const cards = firstChart ? [firstChart.chart] : template ? createTemplateCards(template) : [];
    const board = createDashboard(title, icon, cards);
    const saved = await save({ type: 'create', board }, `Created ${title}.`);
    if (firstChart) {
      if (saved) firstChart.onSaved(board);
      else setStatus(current => current ?? { message: 'Couldn’t save the chart. Try again.', error: true });
    } else if (saved) {
      onOpenDashboard(board.id as ActiveTab);
    }
  }

  function movePage(move: Move) {
    const page = pages.find(item => item.id === move.boardId);
    if (page) void save(move, `Moved ${page.title}.`);
  }

  const startReorder = useListReorder({
    list,
    dialog,
    rowSurface: '.dashboard-manager-page',
    isBusy: () => pending.current,
    onMove: async (from, to) => {
      const page = pages[from];
      const move: Move = {
        type: 'move', boardId: page.id, relativeTo: pages[to].id, position: to > from ? 'after' : 'before',
      };
      const saved = await save(move, `Moved ${page.title} to position ${to + 1} of ${pages.length}.`, true).catch(() => false);
      if (!saved) setStatus(current => current ?? { message: 'Couldn’t reorder dashboards. Try again.', error: true });
      return saved;
    },
  });
  const gripDisabled = busy || pages.length < 2;
  const gripTitle = busy ? 'Wait for the current change to save'
    : gripDisabled ? 'Add another dashboard to reorder' : 'Drag to reorder';

  const nameError = dashboardNameError(name, dashboards, editor?.type === 'edit' ? editor.board.id : undefined);
  const displayNameError = name.length > 0 ? nameError : undefined;
  const actionLabel = firstChart ? 'Create dashboard and save chart' : editor?.type === 'create' ? 'Create dashboard' : 'Save changes';
  const visibleActionLabel = firstChart ? 'Create & save' : actionLabel;
  const shortActionLabel = !firstChart && editor?.type === 'create' ? 'Create' : 'Save';
  const fields = (
    <form className="dashboard-manager-form" data-reorder-detail onSubmit={event => { event.preventDefault(); void saveEditor(); }}>
      {editor?.type === 'create' && !firstChart && (
        <div className="form-group dashboard-template-field">
          <label htmlFor={formId + '-template'}>Start from</label>
          <DashboardSelect id={formId + '-template'} value={editor.templateId} disabled={busy}
            onChange={event => chooseTemplate(event.target.value)}>
            <option value="">Blank dashboard</option>
            {DASHBOARD_TEMPLATES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </DashboardSelect>
          {template && <p className="dashboard-template-help">{template.description}</p>}
        </div>
      )}
      <div className="dashboard-manager-editor-row">
        <div className="dashboard-manager-identity">
          <DashboardIconPicker icon={icon} onChange={setIcon} disabled={busy} />
          <div className="form-group">
            <label htmlFor={formId + '-name'}>Dashboard name</label>
            <input ref={nameInput} id={formId + '-name'} type="text" required maxLength={DASHBOARD_NAME_LENGTH}
              value={name} disabled={busy} onChange={event => setName(event.target.value)}
              aria-invalid={Boolean(displayNameError) || undefined} aria-describedby={displayNameError ? formId + '-name-error' : undefined} />
            {displayNameError && (
              <small role="alert" id={formId + '-name-error'}>{displayNameError}</small>
            )}
          </div>
        </div>
        <div className="dashboard-manager-form-actions">
          <button type="button" className="btn btn-sm" onClick={firstChart ? onClose : closeEditor} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={Boolean(nameError) || busy}
            aria-label={actionLabel}>
            <span className="dashboard-editor-action-label">{visibleActionLabel}</span>
            <span className="dashboard-editor-action-short">{shortActionLabel}</span>
          </button>
        </div>
      </div>
    </form>
  );
  const newHome = status?.previousHome && status.previousHome !== navigation.home
    ? pages.find(page => page.id === navigation.home)?.title : undefined;
  const feedback = (
    <p className={!status || status.announceOnly ? 'visually-hidden' : 'dashboard-manager-status'}
      role={status?.error ? 'alert' : 'status'}>{status?.message}{newHome && ` ${newHome} is Home.`}</p>
  );

  if (firstChart) {
    return (
      <DashboardActionDialog title="Dashboard Manager" className="dashboard-manager" busy={busy}
        onDismiss={onClose} trigger={firstChart.trigger} initialFocus={nameInput}>
        <p className="dashboard-manager-draft">Save “{firstChart.chart.title}” to a new dashboard.</p>
        {fields}
        {feedback}
      </DashboardActionDialog>
    );
  }

  return (
    <FilterSelectionModal dialog={dialog} title="Dashboard Manager" className="dashboard-manager" busy={busy} onClose={onClose}>
      <div className="dashboard-manager-toolbar">
        <button ref={newButton} type="button" className="btn btn-primary btn-sm"
          onClick={event => openEditor(event.currentTarget)} disabled={busy || editor?.type === 'create'}>
          <Plus size={15} aria-hidden="true" /> New dashboard
        </button>
        <button type="button" className="btn btn-sm btn-ghost"
          disabled={!canReset || busy}
          onClick={() => void save({ type: 'reset-navigation' }, 'Restored navigation defaults.')}>
          <Undo2 size={14} aria-hidden="true" /> Restore navigation defaults
        </button>
      </div>
      {editor?.type === 'create' && fields}
      <ol className="dashboard-manager-list list-reorder" ref={list} onPointerDown={startReorder}>
        {pages.map((page, index) => {
          const { id, title, board } = page;
          const hidden = navigation.hidden.includes(id);
          const home = id === navigation.home;
          const changeVisibility = hidden ? 'Show' : 'Hide';
          return (
            <li key={id} className="dashboard-manager-row" data-dashboard-page={id}>
              <button type="button" className="btn btn-ghost dashboard-manager-grip"
                aria-label={`Drag ${title} to reorder`} title={gripTitle} tabIndex={-1} disabled={gripDisabled} data-reorder-grip>
                <GripVertical size={16} aria-hidden="true" />
              </button>
              <button type="button" className="dashboard-manager-page" disabled={busy} onClick={() => onOpenDashboard(id)} title={`Open ${title}`}>
                <span className="dashboard-manager-page-icon"><DashboardIcon icon={page.icon} size={17} /></span>
                <span className="dashboard-manager-title">
                  <strong>{title}</strong>
                  <small>{board ? `${board.charts.length} ${board.charts.length === 1 ? 'chart' : 'charts'}` : 'Built-in'}
                    {home ? ' · Home' : hidden ? ' · Hidden' : ''}
                  </small>
                </span>
              </button>
              <div className="dashboard-manager-controls" aria-label={`${title} controls`} role="group">
                <RowButton label={`Move ${title} up`} unavailable={busy || index === 0} onClick={() =>
                  movePage({ type: 'move', boardId: id, relativeTo: pages[index - 1].id, position: 'before' })}>
                  <ArrowUp size={15} aria-hidden="true" />
                </RowButton>
                <RowButton label={`Move ${title} down`} unavailable={busy || index === pages.length - 1} onClick={() =>
                  movePage({ type: 'move', boardId: id, relativeTo: pages[index + 1].id, position: 'after' })}>
                  <ArrowDown size={15} aria-hidden="true" />
                </RowButton>
                <RowButton label={`${changeVisibility} ${title}`} unavailable={busy || (!hidden && visibleCount === 1)} onClick={() =>
                  void save({ type: 'visibility', boardId: id, hidden: !hidden }, `${hidden ? 'Showing' : 'Hidden'} ${title}.`)}>
                  {hidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </RowButton>
                <RowButton label={home ? `${title} is Home` : `Make ${title} Home`} unavailable={busy || home || hidden}
                  onClick={() => void save({ type: 'home', boardId: id }, `${title} is Home.`)}>
                  <House size={16} aria-hidden="true" className={home ? 'dashboard-is-home' : undefined} />
                </RowButton>
                {board && (
                  <>
                    <RowButton label={`Edit ${title}`} unavailable={busy} onClick={event => openEditor(event.currentTarget, board)}>
                      <Pencil size={15} aria-hidden="true" />
                    </RowButton>
                    <RowButton label={`Duplicate ${title}`} unavailable={busy} onClick={() => {
                      const newId = createDashboardId();
                      const name = copiedDashboardName(title, dashboards.map(candidate => candidate.name));
                      void save({ type: 'duplicate', boardId: id, newId, name }, `Created ${name}.`);
                    }}>
                      <Copy size={15} aria-hidden="true" />
                    </RowButton>
                    <RowButton label={`Delete ${title}`} unavailable={busy} onClick={() => {
                      setEditor(null);
                      setDeleting(board);
                      setStatus(undefined);
                    }}>
                      <Trash2 size={16} aria-hidden="true" className="dashboard-manager-delete-icon" />
                    </RowButton>
                  </>
                )}
              </div>
              {editor?.type === 'edit' && editor.board.id === id && fields}
              {deleting?.id === id && (
                <div className="dashboard-manager-confirm" data-reorder-detail>
                  <p>Delete “{deleting.name}” and its {deleting.charts.length === 1 ? 'chart' : 'charts'}?</p>
                  <div className="dashboard-manager-form-actions">
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setDeleting(null)}>Cancel</button>
                    <button type="button" className="btn btn-sm btn-danger-ghost" disabled={busy} onClick={() => {
                      void save({ type: 'delete', boardId: id, expected: deleting }, `Deleted ${deleting.name}.`)
                        .then(saved => {
                          setDeleting(null);
                          if (saved) newButton.current?.focus();
                        });
                    }}>Delete</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {feedback}
    </FilterSelectionModal>
  );
}
