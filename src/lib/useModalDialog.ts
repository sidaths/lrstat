import { useEffect, type RefObject } from 'react';

export function pointerOutsideDialog(dialog: HTMLDialogElement, { clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>) {
  const bounds = dialog.getBoundingClientRect();
  return clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom;
}

export function useModalDialog(
  dialogRef: RefObject<HTMLDialogElement | null>,
  open: boolean,
  canDismiss: boolean
) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [dialogRef, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open || !canDismiss) return;
    const close = () => dialog.close();
    window.addEventListener('popstate', close);
    window.addEventListener('hashchange', close);
    return () => {
      window.removeEventListener('popstate', close);
      window.removeEventListener('hashchange', close);
    };
  }, [canDismiss, dialogRef, open]);

  // Browsers with closedBy apply the dialog's own light-dismiss policy.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open || !canDismiss || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const onDown = (event: PointerEvent) => {
      pressedOutside = pointerOutsideDialog(dialog, event);
    };
    const onUp = (event: PointerEvent) => {
      if (pressedOutside && pointerOutsideDialog(dialog, event)) dialog.close();
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [canDismiss, dialogRef, open]);
}
