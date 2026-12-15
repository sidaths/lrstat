import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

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
export function usePanelFullscreen(focusBoundary?: RefObject<HTMLElement | null>) {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const panel = focusBoundary?.current;
    const toggle = panel?.querySelector<HTMLButtonElement>('.card-actions button');
    toggle?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (panel) {
        if (e.key !== 'Tab' && e.key !== 'Escape') return;
        // A dialog or portalled control owns its own keyboard interaction.
        if (e.defaultPrevented || e.isComposing || document.querySelector('dialog:modal')) return;
        if (e.target !== document.body && !(e.target instanceof Node && panel.contains(e.target))) return;
        if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) wrapPanelTab(panel, e);
      }
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      if (toggle?.isConnected) toggle.focus();
    };
  }, [isFullscreen, focusBoundary]);

  return {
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
}: PanelHeaderProps) {
  return (
    <div className={`card-header${toolbar ? ' has-toolbar' : ''}`}>
      <h3 className="card-title">{title}</h3>
      {toolbar && <div className="card-toolbar">{toolbar}</div>}
      {cornerActions && <div className="card-actions">{cornerActions}</div>}
      {subtitle && <p className="card-subtitle">{subtitle}</p>}
    </div>
  );
}

interface PanelCardProps {
  title: string;
  subtitle?: ReactNode;
  className?: string;
  headerRight?: ReactNode;
  ariaLabel?: string;
  containFocus?: boolean;
  onEscape?: () => void;
  children: ReactNode;
}

/**
 * Reusable card wrapper for non-chart panels (tables, metadata summaries, rule
 * editors) providing a consistent header and top-right fullscreen button.
 */
export function PanelCard({
  title,
  subtitle,
  className = '',
  headerRight,
  ariaLabel,
  containFocus,
  onEscape,
  children,
}: PanelCardProps) {
  const panel = useRef<HTMLElement>(null);
  const { isFullscreen, toggleFullscreen } = usePanelFullscreen(containFocus ? panel : undefined);

  return (
    <section
      ref={panel}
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
        cornerActions={
          <FullscreenButton
            isFullscreen={isFullscreen}
            onToggle={toggleFullscreen}
            title={title}
          />
        }
      />
      {children}
    </section>
  );
}
