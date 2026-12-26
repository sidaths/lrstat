import {
  useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent,
  type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react';
import {
  ArrowDown, ArrowUp, ChevronDown, Copy, Eye, EyeOff, GripVertical, House, Pencil, Plus, Undo2, X,
} from 'lucide-react';
import {
  createDashboard, createDashboardId, createDashboardNavigation, DASHBOARD_NAME_LENGTH,
  DEFAULT_DASHBOARD_ICON, isDashboardName, type DashboardAction,
} from '../lib/dashboards';
import { createTemplateCards, DASHBOARD_TEMPLATES } from '../lib/dashboardTemplates';
import type { DashboardPage } from '../lib/dashboardRoutes';
import type { ActiveTab } from '../lib/urlState';
import type { Dashboard, DashboardNavigation } from '../types/photo';
import { DASHBOARD_ICONS, DashboardIcon } from './DashboardIcon';
import { DashboardSelect } from './DashboardSelect';
import { FilterSelectionModal } from './FilterSelectionModal';
import './DashboardManager.css';

interface Props {
  pages: readonly DashboardPage[];
  dashboards: readonly Dashboard[];
  navigation: DashboardNavigation;
  onUpdate: (action: DashboardAction, onError: (message: string) => void) => Promise<boolean>;
  onOpenDashboard: (tab: ActiveTab) => void;
  onClose: () => void;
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

function DashboardIconPicker({ icon, onChange }: { icon: string; onChange: (icon: string) => void }) {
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
        aria-label={label} title={label} aria-expanded={open} aria-controls={open ? panelId : undefined}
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
              aria-pressed={key === icon}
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

function copiedDashboardName(name: string, pages: readonly DashboardPage[]) {
  const names = new Set(pages.filter(page => page.board).map(page => page.title.toLowerCase()));
  let index = 1;
  let title: string;
  do {
    const suffix = index === 1 ? ' copy' : ` copy ${index}`;
    title = name.slice(0, DASHBOARD_NAME_LENGTH - suffix.length).trimEnd() + suffix;
    index++;
  } while (names.has(title.toLowerCase()));
  return title;
}

export function DashboardManager({ pages, dashboards, navigation, onUpdate, onOpenDashboard, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const editorOpener = useRef<HTMLButtonElement>(null);
  const restoreEditorFocus = useRef(false);
  const list = useRef<HTMLOListElement>(null);
  const formId = useId();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string>(DEFAULT_DASHBOARD_ICON);
  const [deleting, setDeleting] = useState<Dashboard | null>(null);
  const [status, setStatus] = useState<{ message: string; error?: boolean }>();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const dragOrigin = useRef<{ id: string; start: number; pointerId: number } | null>(null);
  const dragFrame = useRef<number>(0);
  const [moveTarget, setMoveTarget] = useState<Move | null>(null);
  const moveTargetRef = useRef<Move | null>(null);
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
  useEffect(() => () => cancelAnimationFrame(dragFrame.current), []);

  async function save(action: DashboardAction, message: string) {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setStatus(undefined);
    try {
      const saved = await onUpdate(action, error => setStatus({ message: error, error: true }));
      if (saved) setStatus({ message });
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
    if (!editor || !isDashboardName(title) || busy) return;
    if (editor.type === 'edit') {
      const { board } = editor;
      if (await save({ type: 'edit', boardId: board.id, name: title, icon, expected: board }, `Updated ${title}.`)) {
        closeEditor();
      }
      return;
    }
    const board = createDashboard(title, icon, template ? createTemplateCards(template) : []);
    if (await save({ type: 'create', board }, `Created ${title}.`)) {
      onOpenDashboard(board.id as ActiveTab);
    }
  }

  function movePage(move: Move) {
    const page = pages.find(item => item.id === move.boardId);
    if (page) void save(move, `Moved ${page.title}.`);
  }

  function markDrop(x: number, y: number) {
    const drag = dragOrigin.current;
    if (!drag) return;
    if (Math.abs(y - drag.start) < 4) {
      moveTargetRef.current = null;
      setMoveTarget(null);
      return;
    }
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-dashboard-page]');
    const relativeTo = row?.dataset.dashboardPage;
    if (!row || !relativeTo || relativeTo === drag.id || !list.current?.contains(row)) {
      moveTargetRef.current = null;
      setMoveTarget(null);
      return;
    }
    const rect = row.getBoundingClientRect();
    const position = y < rect.top + rect.height / 2 ? 'before' : 'after';
    if (moveTargetRef.current?.relativeTo === relativeTo && moveTargetRef.current.position === position) return;
    const move: Move = { type: 'move', boardId: drag.id, relativeTo, position };
    moveTargetRef.current = move;
    setMoveTarget(move);
  }

  function scrollDuringDrag(x: number, y: number) {
    const scroller = dialog.current;
    if (!scroller || !dragOrigin.current) return;
    const bounds = scroller.getBoundingClientRect();
    const step = y < bounds.top + 32 ? -12 : y > bounds.bottom - 32 ? 12 : 0;
    if (!step) return;
    const before = scroller.scrollTop;
    scroller.scrollTop += step;
    markDrop(x, y);
    if (scroller.scrollTop !== before) {
      dragFrame.current = requestAnimationFrame(() => scrollDuringDrag(x, y));
    }
  }

  function moveDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragOrigin.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { clientX, clientY } = event;
    cancelAnimationFrame(dragFrame.current);
    markDrop(clientX, clientY);
    if (Math.abs(clientY - drag.start) >= 4) {
      dragFrame.current = requestAnimationFrame(() => scrollDuringDrag(clientX, clientY));
    }
  }

  function endDrag() {
    cancelAnimationFrame(dragFrame.current);
    dragOrigin.current = null;
    moveTargetRef.current = null;
    setMoveTarget(null);
  }

  const fields = (
    <form className="dashboard-manager-form" onSubmit={event => { event.preventDefault(); void saveEditor(); }}>
      {editor?.type === 'create' && (
        <div className="form-group dashboard-template-field">
          <label htmlFor={formId + '-template'}>Start from</label>
          <DashboardSelect id={formId + '-template'} value={editor.templateId}
            onChange={event => chooseTemplate(event.target.value)}>
            <option value="">Blank dashboard</option>
            {DASHBOARD_TEMPLATES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </DashboardSelect>
          {template && <p className="dashboard-template-help">{template.description}</p>}
        </div>
      )}
      <div className="dashboard-manager-editor-row">
        <div className="dashboard-manager-identity">
          <DashboardIconPicker icon={icon} onChange={setIcon} />
          <div className="form-group">
            <label htmlFor={formId + '-name'}>Dashboard name</label>
            <input ref={nameInput} id={formId + '-name'} type="text" required maxLength={DASHBOARD_NAME_LENGTH}
              value={name} onChange={event => setName(event.target.value)} />
          </div>
        </div>
        <div className="dashboard-manager-form-actions">
          <button type="button" className="btn btn-sm" onClick={closeEditor}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={!isDashboardName(name.trim()) || busy}
            aria-label={editor?.type === 'create' ? 'Create dashboard' : 'Save changes'}>
            <span className="dashboard-editor-action-label">{editor?.type === 'create' ? 'Create dashboard' : 'Save changes'}</span>
            <span className="dashboard-editor-action-short">{editor?.type === 'create' ? 'Create' : 'Save'}</span>
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <FilterSelectionModal dialog={dialog} title="Dashboard Manager" className="dashboard-manager" onClose={onClose}>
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
      <ol className="dashboard-manager-list" ref={list}>
        {pages.map((page, index) => {
          const { id, title, board } = page;
          const hidden = navigation.hidden.includes(id);
          const home = id === navigation.home;
          const changeVisibility = hidden ? 'Show' : 'Hide';
          return (
            <li key={id} className="dashboard-manager-row" data-dashboard-page={id}
              data-drop={moveTarget?.relativeTo === id ? moveTarget.position : undefined}>
              <button type="button" className="btn btn-ghost dashboard-manager-grip"
                aria-label={`Drag ${title} to reorder`} title="Drag to reorder" tabIndex={-1}
                onPointerDown={event => {
                  if (event.button !== 0 || !event.isPrimary || pending.current) return;
                  dragOrigin.current = { id, start: event.clientY, pointerId: event.pointerId };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={moveDrag}
                onPointerUp={event => {
                  if (dragOrigin.current?.pointerId !== event.pointerId) return;
                  markDrop(event.clientX, event.clientY);
                  const target = moveTargetRef.current;
                  endDrag();
                  if (target) movePage(target);
                }}
                onLostPointerCapture={endDrag}>
                <GripVertical size={16} aria-hidden="true" />
              </button>
              <button type="button" className="dashboard-manager-page" onClick={() => onOpenDashboard(id)} title={`Open ${title}`}>
                <span className="dashboard-manager-page-icon"><DashboardIcon icon={page.icon} size={17} /></span>
                <span className="dashboard-manager-title">
                  <strong>{title}</strong>
                  <small>{board ? `${board.charts.length} ${board.charts.length === 1 ? 'chart' : 'charts'}` : 'Built-in'}
                    {home ? ' · Home' : hidden ? ' · Hidden' : ''}
                  </small>
                </span>
              </button>
              <div className="dashboard-manager-controls" aria-label={`${title} controls`} role="group">
                <RowButton label={`Move ${title} up`} unavailable={index === 0} onClick={() =>
                  movePage({ type: 'move', boardId: id, relativeTo: pages[index - 1].id, position: 'before' })}>
                  <ArrowUp size={15} aria-hidden="true" />
                </RowButton>
                <RowButton label={`Move ${title} down`} unavailable={index === pages.length - 1} onClick={() =>
                  movePage({ type: 'move', boardId: id, relativeTo: pages[index + 1].id, position: 'after' })}>
                  <ArrowDown size={15} aria-hidden="true" />
                </RowButton>
                <RowButton label={`${changeVisibility} ${title}`} unavailable={!hidden && visibleCount === 1} onClick={() =>
                  void save({ type: 'visibility', boardId: id, hidden: !hidden }, `${hidden ? 'Showing' : 'Hidden'} ${title}.`)}>
                  {hidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </RowButton>
                <RowButton label={home ? `${title} is Home` : `Make ${title} Home`} unavailable={home || hidden}
                  onClick={() => void save({ type: 'home', boardId: id }, `${title} is Home.`)}>
                  <House size={16} aria-hidden="true" className={home ? 'dashboard-is-home' : undefined} />
                </RowButton>
                {board && (
                  <>
                    <RowButton label={`Edit ${title}`} onClick={event => openEditor(event.currentTarget, board)}>
                      <Pencil size={15} aria-hidden="true" />
                    </RowButton>
                    <RowButton label={`Duplicate ${title}`} onClick={() => {
                      const newId = createDashboardId();
                      const name = copiedDashboardName(title, pages);
                      void save({ type: 'duplicate', boardId: id, newId, name }, `Created ${name}.`);
                    }}>
                      <Copy size={15} aria-hidden="true" />
                    </RowButton>
                    <RowButton label={`Delete ${title}`} onClick={() => {
                      setEditor(null);
                      setDeleting(board);
                      setStatus(undefined);
                    }}>
                      <X size={16} aria-hidden="true" />
                    </RowButton>
                  </>
                )}
              </div>
              {editor?.type === 'edit' && editor.board.id === id && fields}
              {deleting?.id === id && (
                <div className="dashboard-manager-confirm">
                  <p>Delete “{deleting.name}” and its {deleting.charts.length === 1 ? 'chart' : 'charts'}?</p>
                  <div className="dashboard-manager-form-actions">
                    <button type="button" className="btn btn-sm" onClick={() => setDeleting(null)}>Cancel</button>
                    <button type="button" className="btn btn-sm btn-danger-ghost" disabled={busy} onClick={() => {
                      void save({ type: 'delete', boardId: id, expected: deleting }, `Deleted ${deleting.name}.`)
                        .then(saved => {
                          setDeleting(null);
                          if (saved) newButton.current?.focus();
                        });
                    }}>Delete dashboard</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <p className="dashboard-manager-status" role={status?.error ? 'alert' : 'status'}>{status?.message}</p>
    </FilterSelectionModal>
  );
}
