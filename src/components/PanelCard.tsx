import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookmarkPlus, Compass, Maximize2, Minimize2 } from 'lucide-react';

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
    focusToggle();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' && e.key !== 'Escape') return;
      // A dialog or portalled control owns its own keyboard interaction.
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog:modal')) return;
      // A saved view can replace a chart with a table while fullscreen.
      const current = panelRef.current;
      if (!current) return;
      if (e.target !== document.body && !(e.target instanceof Node && current.contains(e.target))) return;
      if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) wrapPanelTab(current, e);
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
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

export interface PanelHeaderProps {
  title: string;
  subtitle?: ReactNode;
  toolbar?: ReactNode;
  cornerActions?: ReactNode;
  onOpenInExplorer?: () => void;
  onAddToDashboard?: (title: string, trigger: HTMLButtonElement) => void;
}

/**
 * Shared panel header keeping title, toolbar controls, and corner actions aligned
 * on the first row while subtitles span the full card width below.
 */
export function PanelHeader({
  title,
  subtitle,
  toolbar,
  cornerActions,
  onOpenInExplorer,
  onAddToDashboard,
}: PanelHeaderProps) {
  return (
    <div className={`card-header${toolbar ? ' has-toolbar' : ''}`}>
      <div className="card-heading">
        <h3 className="card-title">{title}</h3>
        {toolbar && <div className="card-toolbar">{toolbar}</div>}
      </div>
      {(onOpenInExplorer || onAddToDashboard || cornerActions) && (
        <div className="card-actions">
          {onOpenInExplorer && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onOpenInExplorer}
              title="Open in Chart Explorer"
              aria-label={`Open ${title} in Chart Explorer`}
            >
              <Compass size={14} aria-hidden="true" />
            </button>
          )}
          {onAddToDashboard && (
            <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog"
              onClick={event => onAddToDashboard(title, event.currentTarget)} title="Add to dashboard"
              aria-label={`Add ${title} to dashboard`}>
              <BookmarkPlus size={14} aria-hidden="true" />
            </button>
          )}
          {cornerActions}
        </div>
      )}
      {subtitle && <p className="card-subtitle">{subtitle}</p>}
    </div>
  );
}

interface PanelCardProps {
  fullscreen?: ReturnType<typeof usePanelFullscreen>;
  title: string;
  subtitle?: ReactNode;
  className?: string;
  headerRight?: ReactNode;
  cornerActions?: ReactNode;
  onOpenInExplorer?: () => void;
  onAddToDashboard?: (title: string, trigger: HTMLButtonElement) => void;
  ariaLabel?: string;
  onEscape?: () => void;
  children: ReactNode;
}

/**
 * Reusable card wrapper for non-chart panels (tables, metadata summaries, rule
 * editors) providing a consistent header and top-right fullscreen button.
 */
export function PanelCard({
  fullscreen,
  title,
  subtitle,
  className = '',
  headerRight,
  cornerActions,
  onOpenInExplorer,
  onAddToDashboard,
  ariaLabel,
  onEscape,
  children,
}: PanelCardProps) {
  const localFullscreen = usePanelFullscreen();
  const { panelRef, isFullscreen, toggleFullscreen } = fullscreen ?? localFullscreen;

  return (
    <section
      ref={panelRef}
      onKeyDown={event => {
        if (onEscape && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          onEscape();
        }
      }}
      className={`card ${className} ${isFullscreen ? 'is-fullscreen' : ''}`.trim()}
      aria-label={ariaLabel}
    >
      <PanelHeader
        title={title}
        subtitle={subtitle}
        toolbar={headerRight}
        onOpenInExplorer={onOpenInExplorer}
        onAddToDashboard={onAddToDashboard}
        cornerActions={
          <>
            {cornerActions}
            <FullscreenButton
              isFullscreen={isFullscreen}
              onToggle={toggleFullscreen}
              title={title}
            />
          </>
        }
      />
      {children}
    </section>
  );
}
