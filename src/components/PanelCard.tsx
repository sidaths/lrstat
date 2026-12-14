import { useEffect, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

/**
 * Manages local fullscreen overlay state for a single dashboard panel,
 * closing on Escape and locking page scroll while active.
 */
export function usePanelFullscreen() {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullscreen]);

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
  children,
}: PanelCardProps) {
  const { isFullscreen, toggleFullscreen } = usePanelFullscreen();

  return (
    <section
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
