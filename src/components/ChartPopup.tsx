import { useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import './ChartPopup.css';

interface Props {
  trigger: RefObject<HTMLButtonElement | null>;
  id: string;
  label: string;
  role: 'menu' | 'listbox';
  last?: boolean;
  onClose: (restoreFocus: boolean) => void;
  children: ReactNode;
}

function enabledItems(box: HTMLElement) {
  return Array.from(box.querySelectorAll<HTMLButtonElement>('button:enabled'));
}

function focusItem(box: HTMLElement, item?: HTMLButtonElement) {
  (item ?? box).focus({ preventScroll: true });
  if (!item) return;
  // Scroll just the menu, never the dashboard or its fullscreen panel.
  const top = item.offsetTop;
  const bottom = top + item.offsetHeight;
  if (top < box.scrollTop) box.scrollTop = top;
  else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
}

export function ChartPopup({ trigger, id, label, role, last, onClose, children }: Props) {
  const popup = useRef<HTMLDivElement>(null);
  const dismiss = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const box = popup.current;
    if (!anchor || !box) return;

    // A top-layer popup avoids clipping but remains part of the panel's
    // focus boundary. Older browsers use the same fixed-position element.
    box.showPopover?.();
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const height = window.innerHeight;
      if (!rect.width || rect.bottom <= 0 || rect.top >= height || anchor.matches(':disabled')) {
        dismiss(false);
        return;
      }
      const inset = 6;
      const gap = 4;
      const above = rect.top - gap - inset;
      const below = height - rect.bottom - gap - inset;
      const viewport = document.documentElement.clientWidth;
      const { style } = box;
      style.minWidth = role === 'listbox' ? rect.width + 'px' : '';
      const upwards = box.scrollHeight + 2 > below && above > below;
      style.maxHeight = Math.max(0, upwards ? above : below) + 'px';
      style.left = Math.max(inset, Math.min(viewport - inset, rect.right) - box.offsetWidth) + 'px';
      style.top = (upwards ? rect.top - gap - box.offsetHeight : rect.bottom + gap) + 'px';
    };
    const outside = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !anchor.contains(target) && !box.contains(target)) dismiss(false);
    };
    place();
    const items = enabledItems(box);
    focusItem(box, last ? items.at(-1) : items.find(item => item.ariaSelected === 'true') ?? items[0]);

    const observer = new ResizeObserver(place);
    observer.observe(anchor);
    observer.observe(box);
    const header = anchor.closest('.card-header');
    if (header) observer.observe(header);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      box.hidePopover?.();
    };
  }, [trigger, role, last]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      // Let native Tab traversal continue from the persistent trigger.
      onClose(true);
      return;
    }
    const box = event.currentTarget;
    const items = enabledItems(box);
    if (!items.length) return;
    const index = items.findIndex(item => item === document.activeElement);
    let next: number;
    switch (event.key) {
      case 'Home': next = 0; break;
      case 'End': next = items.length - 1; break;
      case 'ArrowDown': next = (index + 1) % items.length; break;
      case 'ArrowUp': next = (index - 1 + items.length) % items.length; break;
      default: return;
    }
    event.preventDefault();
    focusItem(box, items[next]);
  }

  return (
    <div className="chart-popup" ref={popup} popover="manual" role={role}
      id={id} aria-label={label} tabIndex={-1} onKeyDown={navigate}>
      {children}
    </div>
  );
}
