import { useId, type KeyboardEventHandler, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { useModalDialog } from '../lib/useModalDialog';

interface Props {
  dialog: RefObject<HTMLDialogElement | null>;
  title: string;
  className: string;
  onClose: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
  busy?: boolean;
  children: ReactNode;
}

export function FilterSelectionModal({ dialog, title, className, onClose, onKeyDown, children, busy = false }: Props) {
  const titleId = useId();
  useModalDialog(dialog, true, !busy);

  return (
    <dialog ref={dialog} className={`import-dialog filter-selection-dialog ${className}`} aria-labelledby={titleId}
      {...({ closedby: busy ? 'none' : 'any' } as Record<string, string>)}
      onClose={onClose} onKeyDown={onKeyDown}
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <div className="dialog-body">
        <div className="dialog-header">
          <h1 id={titleId}>{title}</h1>
          <button type="button" className="btn btn-ghost" aria-label="Close dialog" disabled={busy} onClick={() => dialog.current?.close()}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
