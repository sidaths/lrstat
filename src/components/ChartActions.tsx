import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BookmarkPlus, ChevronDown, Compass, type LucideIcon } from 'lucide-react';
import { ChartPopup } from './ChartPopup';
import { useChartControlFocus } from './useChartControlFocus';
import './ChartActions.css';

export interface ChartAction {
  id: string;
  icon: LucideIcon;
  label: string;
  ariaLabel?: string;
  tooltip?: string;
  disabled?: boolean;
  pressed?: boolean;
  description?: string;
  describedBy?: string;
  hasDialog?: boolean;
  run: (trigger: HTMLButtonElement) => void;
}

export function chartNavigationActions(
  title: string,
  onOpenInExplorer?: () => void,
  onAddToDashboard?: (title: string, trigger: HTMLButtonElement) => void,
): ChartAction[] {
  const actions: ChartAction[] = [];
  if (onOpenInExplorer) actions.push({
    id: 'explorer', icon: Compass, label: 'Open in Chart Explorer',
    ariaLabel: `Open ${title} in Chart Explorer`, run: onOpenInExplorer,
  });
  if (onAddToDashboard) actions.push({
    id: 'add', icon: BookmarkPlus, label: 'Add to dashboard…', tooltip: 'Add to dashboard',
    ariaLabel: `Add ${title} to dashboard`, hasDialog: true,
    run: trigger => onAddToDashboard(title, trigger),
  });
  return actions;
}

// The overflow button is the visible equivalent of a hidden chart command.
export function findChartAction(container: HTMLElement | null, id: string) {
  return container?.querySelector<HTMLButtonElement>(`.chart-action-direct[data-chart-action="${id}"]:not([hidden]):enabled`)
    ?? container?.querySelector<HTMLButtonElement>('.chart-actions-trigger:not([hidden])');
}

export function ChartActions({ title, actions, fullscreen, collapsed }: {
  title: string;
  actions: readonly ChartAction[];
  fullscreen: ReactNode;
  collapsed: boolean;
}) {
  const id = useId();
  const { root: group, lastFocused, ...focusEvents } = useChartControlFocus();
  const trigger = useRef<HTMLButtonElement>(null);
  const compact = collapsed && actions.length > 1;
  const previousCompact = useRef(compact);
  const [menu, setMenu] = useState<'first' | 'last' | null>(null);

  const close = useCallback((restoreFocus: boolean) => {
    setMenu(null);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const changed = previousCompact.current !== compact;
    previousCompact.current = compact;
    const oldFocus = lastFocused.current;
    // A chart resize can temporarily disable PNG export one frame after
    // focus moved from its menu item to the newly visible button.
    const disabled = oldFocus?.matches(':disabled');
    if (!changed && !disabled) return;
    const active = group.current?.ownerDocument.activeElement;
    if (oldFocus && (active === oldFocus || active === group.current?.ownerDocument.body)) {
      if (compact && (disabled || oldFocus.matches('.chart-action-direct'))) {
        close(true);
      } else if (!compact && (disabled || oldFocus.matches('.chart-actions-trigger, .chart-action-menu-item'))) {
        const equivalent = oldFocus.dataset.chartAction && findChartAction(group.current, oldFocus.dataset.chartAction);
        (equivalent || group.current?.querySelector<HTMLButtonElement>('[data-fullscreen-toggle]'))
          ?.focus({ preventScroll: true });
      }
    }
    if (changed && !compact) close(false);
  }, [actions, close, compact, group, lastFocused]);

  const open = compact && menu !== null;
  return (
    <div ref={group} className="card-actions chart-actions" {...focusEvents}>
      {actions.map(({ id: actionId, icon: Icon, label, ariaLabel, tooltip, disabled, pressed, description, describedBy, hasDialog, run }) => (
        <button key={actionId} type="button" data-chart-action={actionId}
          className={`btn btn-ghost btn-sm chart-action-direct${pressed ? ' is-active' : ''}`}
          hidden={compact} disabled={disabled} aria-pressed={pressed} aria-label={ariaLabel ?? label}
          aria-description={description} aria-describedby={describedBy} aria-haspopup={hasDialog ? 'dialog' : undefined}
          title={tooltip ?? label} onClick={event => run(event.currentTarget)}
        >
          <Icon size={14} aria-hidden="true" />
        </button>
      ))}
      {fullscreen}
      <button ref={trigger} type="button" className="btn btn-sm chart-actions-trigger" hidden={!compact}
        aria-label="Chart actions" title="Chart actions" aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => open ? close(true) : setMenu('first')}
        onKeyDown={event => {
          if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.nativeEvent.isComposing) return;
          event.preventDefault();
          setMenu(event.key === 'ArrowUp' ? 'last' : 'first');
        }}
      >
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <ChartPopup trigger={trigger} label={`Chart actions for ${title}`} id={id} role="menu" last={menu === 'last'}
          onClose={close}
        >
          {actions.map(({ id: actionId, icon: Icon, label, ariaLabel, tooltip, disabled, pressed, description, describedBy, hasDialog, run }) => (
            <button key={actionId} type="button" role="menuitem" tabIndex={-1} data-chart-action={actionId}
              className="chart-action-menu-item" data-active={pressed || undefined} aria-label={ariaLabel ?? label}
              aria-description={description} aria-describedby={describedBy} aria-haspopup={hasDialog ? 'dialog' : undefined}
              title={tooltip ?? label} disabled={disabled}
              onClick={() => {
                const invoker = trigger.current;
                close(true);
                if (invoker) run(invoker);
              }}
            >
              <Icon size={14} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </ChartPopup>
      )}
    </div>
  );
}
