import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { X } from 'lucide-react';
import './InfoToast.css';

interface InfoToastProps {
  children: ReactNode;
  timeoutMs?: number;
  onDismiss: () => void;
}

export function InfoToast({ children, timeoutMs = 10_000, onDismiss }: InfoToastProps) {
  const [ready, setReady] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    // Give the empty live region a paint before adding the announcement.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setReady(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div
      className={ready ? `info-toast${exiting ? ' is-exiting' : ''}` : 'visually-hidden'}
      data-hovered={hovered || undefined}
      style={{ '--info-toast-timeout': `${timeoutMs}ms` } as CSSProperties}
      onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }}
      onPointerLeave={event => { if (event.pointerType !== 'touch') setHovered(false); }}
      onAnimationEnd={event => { if (event.target === event.currentTarget) onDismiss(); }}
    >
      <span className={ready ? 'info-toast-message' : undefined} role="status">{ready ? children : null}</span>
      {ready && (
        <button
          type="button"
          className="info-toast-dismiss"
          aria-label="Dismiss notification"
          onClick={onDismiss}
        >
          <svg className="info-toast-ring" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <circle className="info-toast-track" cx="10" cy="10" r="8" />
            <circle
              className="info-toast-progress"
              cx="10" cy="10" r="8" pathLength="1" transform="rotate(-90 10 10)"
              onAnimationEnd={() => {
                if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) onDismiss();
                else setExiting(true);
              }}
            />
          </svg>
          <X className="info-toast-close-icon" size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
