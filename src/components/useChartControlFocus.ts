import { useRef, type FocusEvent } from 'react';

export function useChartControlFocus() {
  const root = useRef<HTMLDivElement>(null);
  const lastFocused = useRef<HTMLElement>(null);

  function onFocusCapture(event: FocusEvent<HTMLDivElement>) {
    lastFocused.current = event.target;
  }

  function onBlurCapture(event: FocusEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    if (event.relatedTarget) {
      lastFocused.current = null;
    } else {
      // A focused control can disappear during a responsive change. Leave
      // it available for focus transfer in this commit's layout effects.
      queueMicrotask(() => {
        const owner = root.current;
        if (owner && !owner.contains(owner.ownerDocument.activeElement)) lastFocused.current = null;
      });
    }
  }

  return { root, lastFocused, onFocusCapture, onBlurCapture };
}
