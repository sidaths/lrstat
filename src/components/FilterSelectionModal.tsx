import { useEffect, useId, useRef, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';

interface Props {
  dialog: RefObject<HTMLDialogElement | null>;
  title: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
}

function outside(event: PointerEvent<HTMLDialogElement>) {
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
}

export function FilterSelectionModal({ dialog, title, className, onClose, children }: Props) {
  const titleId = useId();
  const pressedOutside = useRef(false);

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    const close = () => el.close();
    window.addEventListener('popstate', close);
    return () => window.removeEventListener('popstate', close);
  }, [dialog]);

  return (
    <dialog ref={dialog} className={`import-dialog filter-selection-dialog ${className}`} aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={event => { pressedOutside.current = !('closedBy' in HTMLDialogElement.prototype) && outside(event); }}
      onPointerUp={event => { if (pressedOutside.current && outside(event)) event.currentTarget.close(); }}>
      <div className="dialog-body">
        <div className="dialog-header">
          <h1 id={titleId}>{title}</h1>
          <button type="button" className="btn btn-ghost" aria-label="Close dialog" onClick={() => dialog.current?.close()}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
