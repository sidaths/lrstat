import { useLayoutEffect, type RefObject } from 'react';

export function useDropdownSheet(isSheet: boolean, backdropRef?: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    if (!isSheet) return;
    const app = document.getElementById('root');
    const backdrop = backdropRef?.current;
    const parent = backdrop?.parentElement;
    // Outside the app, the sheet can lock the entire root. A sheet inside
    // a fullscreen card or dialog locks only the content behind it there.
    const background = parent && app?.contains(parent) ? [...parent.children] : app ? [app] : [];
    const inerted = background.filter((el): el is HTMLElement => el instanceof HTMLElement &&
      el !== backdrop && !(el instanceof HTMLDialogElement) && !el.inert);
    const prevOverflow = document.body.style.overflow;
    for (const element of inerted) element.inert = true;
    document.body.style.overflow = 'hidden';
    return () => {
      for (const element of inerted) element.inert = false;
      document.body.style.overflow = prevOverflow;
    };
  }, [backdropRef, isSheet]);
}
