import { useEffect, type RefObject } from 'react';

export function pointerOutsideDialog(dialog: HTMLDialogElement, { clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>) {
  const bounds = dialog.getBoundingClientRect();
  return clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom;
}

export function useModalDialog(
  dialogRef: RefObject<HTMLDialogElement | null>,
  open: boolean,
  canLightDismiss: boolean
) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [dialogRef, open]);

  // Browsers with closedBy apply the dialog's own light-dismiss policy.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const onDown = (event: PointerEvent) => {
      pressedOutside = pointerOutsideDialog(dialog, event);
    };
    const onUp = (event: PointerEvent) => {
      if (canLightDismiss && pressedOutside && pointerOutsideDialog(dialog, event)) dialog.close();
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [canLightDismiss, dialogRef]);
}
