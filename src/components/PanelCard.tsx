import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { chartNavigationActions, type ChartAction } from './ChartActions';
import { ChartCardHeader, ChartTableHeaderTarget } from './ChartCardHeader';

// A preview can enable Save or hide the entire list between keystrokes.
// Resolve the two ends on demand and leave ordinary Tab traversal native.
function wrapPanelTab(panel: HTMLElement, event: KeyboardEvent) {
  const controls = Array.from(panel.querySelectorAll<HTMLElement>(
    'button, input, select, textarea, a[href], [tabindex]'
  )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') &&
    !el.closest('[inert]') && el.getClientRects().length);
  const first = controls[0];
  const last = controls.at(-1);
  // Removing a focused control (for example Undo) can leave focus on body.
  if (event.target === document.body || event.target === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

/**
 * Manages local fullscreen overlay state for a single dashboard panel,
 * closing on Escape and locking page scroll while active.
 */
export function usePanelFullscreen() {
  const panelRef = useRef<HTMLElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const panel = panelRef.current;
    if (!isFullscreen || !panel) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusToggle = () => panelRef.current?.querySelector<HTMLButtonElement>('[data-fullscreen-toggle]')?.focus();
    const inerted = new Set<HTMLElement>();
    const inertSiblings = () => {
      for (let el = panelRef.current; el?.parentElement && el.parentElement !== document.body; el = el.parentElement) {
        for (const sibling of el.parentElement.children) {
          // A native modal can escape inherited inertness, but setting it
          // on the dialog itself would disable its controls in the top layer.
          if (sibling !== el && sibling instanceof HTMLElement &&
              !(sibling instanceof HTMLDialogElement) && !sibling.inert) {
            sibling.inert = true;
            inerted.add(sibling);
          }
        }
      }
    };
    const observeSiblings = new MutationObserver(inertSiblings);
    for (let parent = panel.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      observeSiblings.observe(parent, { childList: true });
    }
    inertSiblings();
    focusToggle();

    let active = true;
    const containFocus = (event: FocusEvent) => {
      if (document.querySelector('dialog:modal') || !(event.target instanceof Node)) return;
      if (!panelRef.current?.contains(event.target)) focusToggle();
    };

    const canHandle = (e: KeyboardEvent) =>
      !e.defaultPrevented && !e.isComposing && !document.querySelector('dialog:modal');
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !canHandle(e)) return;
      // Let nested controls consume Escape before dismissing the panel.
      window.setTimeout(() => {
        if (active && canHandle(e)) setIsFullscreen(false);
      }, 0);
    };
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || !canHandle(e)) return;
      if (panelRef.current) wrapPanelTab(panelRef.current, e);
    };
    window.addEventListener('keydown', onEscape, true);
    window.addEventListener('keydown', onTab);
    document.addEventListener('focusin', containFocus);

    return () => {
      active = false;
      window.removeEventListener('keydown', onEscape, true);
      window.removeEventListener('keydown', onTab);
      document.removeEventListener('focusin', containFocus);
      observeSiblings.disconnect();
      for (const sibling of inerted) sibling.inert = false;
      document.body.style.overflow = prevOverflow;
      focusToggle();
    };
  }, [isFullscreen]);

  return {
    panelRef,
    isFullscreen,
    toggleFullscreen: () => setIsFullscreen((f) => !f),
  };
}

interface FullscreenButtonProps {
  isFullscreen: boolean;
  onToggle: () => void;
  title: string;
}

export function FullscreenButton({ isFullscreen, onToggle, title }: FullscreenButtonProps) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      data-fullscreen-toggle
      onClick={onToggle}
      title={isFullscreen ? 'Exit full screen (Esc)' : 'Full screen'}
      aria-label={isFullscreen ? `Exit full screen for ${title}` : `View ${title} full screen`}
      aria-pressed={isFullscreen}
    >
      {isFullscreen ? (
        <Minimize2 size={14} aria-hidden="true" />
      ) : (
        <Maximize2 size={14} aria-hidden="true" />
      )}
    </button>
  );
}

interface PanelHeaderProps {
  title: string;
  subtitle?: ReactNode;
  scope?: ReactNode;
  toolbar?: ReactNode;
  cornerActions: ReactNode;
}

export function PanelHeader({ title, subtitle, scope, toolbar, cornerActions }: PanelHeaderProps) {
  return (
    <div className={`card-header${toolbar ? ' has-toolbar' : ''}`}>
      <div className="card-heading">
        <h3 className="card-title">{title}</h3>
        {toolbar && <div className="card-toolbar">{toolbar}</div>}
      </div>
      {cornerActions && <div className="card-actions">{cornerActions}</div>}
      {subtitle && <p className="card-subtitle">{subtitle}</p>}
      {scope}
    </div>
  );
}

interface PanelCardProps {
  fullscreen?: ReturnType<typeof usePanelFullscreen>;
  title: string;
  subtitle?: ReactNode;
  scope?: ReactNode;
  className?: string;
  headerRight?: ReactNode;
  viewControl?: ReactNode;
  optionReserve?: readonly ReactNode[];
  /** Supply an empty list for chart panels with no extra commands. */
  actions?: readonly ChartAction[];
  onOpenInExplorer?: () => void;
  onAddToDashboard?: (title: string, trigger: HTMLButtonElement) => void;
  ariaLabel?: string;
  onEscape?: () => void;
  children: ReactNode;
}

export function PanelCard({
  fullscreen,
  title,
  subtitle,
  scope,
  className = '',
  headerRight,
  viewControl,
  optionReserve,
  actions,
  onOpenInExplorer,
  onAddToDashboard,
  ariaLabel,
  onEscape,
  children,
}: PanelCardProps) {
  const localFullscreen = usePanelFullscreen();
  const { panelRef, isFullscreen, toggleFullscreen } = fullscreen ?? localFullscreen;
  const tableToolsTarget = useRef<HTMLDivElement>(null);
  const fullscreenButton = <FullscreenButton isFullscreen={isFullscreen} onToggle={toggleFullscreen} title={title} />;

  return (
    <section
      ref={panelRef}
      onKeyDown={event => {
        if (onEscape && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          onEscape();
        }
      }}
      className={`card ${className} ${isFullscreen ? 'is-fullscreen' : ''}`.trim()}
      role={isFullscreen ? 'dialog' : undefined}
      aria-modal={isFullscreen || undefined}
      aria-label={ariaLabel ?? (isFullscreen ? title : undefined)}
    >
      {actions || viewControl || onOpenInExplorer || onAddToDashboard ? (
        <ChartCardHeader title={title} subtitle={subtitle} scope={scope} toolbar={headerRight}
          viewControl={viewControl} tableToolsRef={tableToolsTarget} optionReserve={optionReserve}
          actions={[...chartNavigationActions(title, onOpenInExplorer, onAddToDashboard), ...(actions ?? [])]}
          fullscreen={fullscreenButton} />
      ) : (
        <PanelHeader title={title} subtitle={subtitle} scope={scope} toolbar={headerRight}
          cornerActions={fullscreenButton} />
      )}
      <ChartTableHeaderTarget value={tableToolsTarget}>{children}</ChartTableHeaderTarget>
    </section>
  );
}
