import { useLayoutEffect } from 'react';

export function useDropdownSheet(isSheet: boolean) {
  useLayoutEffect(() => {
    if (!isSheet) return;
    // Dropdowns are portalled outside the React root.
    const app = document.getElementById('root');
    const wasInert = app?.inert ?? false;
    const prevOverflow = document.body.style.overflow;
    if (app) app.inert = true;
    document.body.style.overflow = 'hidden';
    return () => {
      if (app) app.inert = wasInert;
      document.body.style.overflow = prevOverflow;
    };
  }, [isSheet]);
}
