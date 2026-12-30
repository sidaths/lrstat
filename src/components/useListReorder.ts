import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import './listReorder.css';

type Point = { x: number; y: number };
type Row = { element: HTMLElement; midpoint: number };
type Gesture = {
  rows: Row[];
  source: HTMLElement;
  index: number;
  slot: number;
  shownSlot: number;
  stride: number;
  copy: HTMLElement;
  offset: Point;
  point: Point;
  frame: number;
};
type Options = {
  list: RefObject<HTMLOListElement | null>;
  dialog?: RefObject<HTMLDialogElement | null>;
  rowSurface?: string;
  isBusy?: () => boolean;
  pageViewportTop?: () => number;
  onMove: (from: number, to: number) => boolean | Promise<boolean>;
};

const PICKUP_DISTANCE = 5;
const SLOT_MARGIN = 8;
const SCROLL_ZONE = 72;
const MAX_SCROLL_STEP = 22;
const LANDING_MS = 220;
const INTERACTIVE = 'button, a, input, select, textarea, label, summary, [role="button"], [contenteditable]';

function pointOf(event: PointerEvent | ReactPointerEvent): Point {
  return { x: event.clientX, y: event.clientY };
}

function translate(x: number, y: number) {
  return `translate3d(${x}px, ${y}px, 0)`;
}

function makeCopy(row: HTMLElement, width: number) {
  const copy = document.createElement('div');
  copy.className = row.className + ' list-reorder-copy';
  for (const child of row.children) {
    if (!child.hasAttribute('data-reorder-detail')) copy.append(child.cloneNode(true));
  }
  copy.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  copy.style.width = `${width}px`;
  return copy;
}

function showSlot(drag: Gesture, slot: number) {
  if (drag.shownSlot === slot) return;
  drag.rows.forEach(({ element }, index) => {
    const shift = index > drag.index && index <= slot ? -drag.stride
      : index >= slot && index < drag.index ? drag.stride : 0;
    element.style.transform = shift ? `translateY(${shift}px)` : '';
  });
  drag.shownSlot = slot;
}

function preview(drag: Gesture, list: HTMLOListElement, scrollTop: number, viewportTop: number, viewportBottom: number) {
  const { x, y } = drag.point;
  const bounds = list.getBoundingClientRect();
  const top = Math.max(bounds.top, viewportTop);
  const bottom = Math.min(bounds.bottom, viewportBottom);
  if (x < bounds.left || x > bounds.right || y < top || y > bottom) {
    showSlot(drag, drag.index);
    return;
  }

  // The remaining rows' midpoints separate the insertion slots. Skip the source,
  // so the original slot can return from either direction using the same boundary.
  const midpoint = (index: number) => drag.rows[index < drag.index ? index : index + 1].midpoint;
  const scrollY = y + scrollTop;
  while (drag.slot < drag.rows.length - 1 && scrollY > midpoint(drag.slot) + SLOT_MARGIN) drag.slot++;
  while (drag.slot > 0 && scrollY < midpoint(drag.slot - 1) - SLOT_MARGIN) drag.slot--;
  showSlot(drag, drag.slot);
  return {
    top, bottom,
    clippedAbove: Math.max(0, viewportTop - bounds.top),
    clippedBelow: Math.max(0, bounds.bottom - viewportBottom),
  };
}

export function useListReorder({ list, dialog, rowSurface, isBusy, pageViewportTop, onMove }: Options) {
  const active = useRef<{ cancel: () => void; rows?: Row[] } | null>(null);
  const landing = useRef<(() => void) | null>(null);
  const clearClickSuppression = useRef<(() => void) | null>(null);
  const clearHighlight = useRef<(() => void) | null>(null);
  const moveItem = useRef(onMove);
  const [, renderSavedOrder] = useState(0);

  useLayoutEffect(() => {
    moveItem.current = onMove;
    const drag = active.current;
    const children = list.current?.children;
    if (drag?.rows && (isBusy?.() || children?.length !== drag.rows.length ||
      drag.rows.some(({ element }, index) => children[index] !== element))) drag.cancel();
    landing.current?.();
  });

  useLayoutEffect(() => () => {
    active.current?.cancel();
    clearClickSuppression.current?.();
    clearHighlight.current?.();
  }, []);

  function suppressReleaseClick() {
    clearClickSuppression.current?.();
    const listeners = new AbortController();
    const stop = () => {
      listeners.abort();
      clearClickSuppression.current = null;
    };
    clearClickSuppression.current = stop;
    const options = { capture: true, signal: listeners.signal };
    window.addEventListener('pointerdown', stop, options);
    window.addEventListener('click', event => {
      if (!event.detail) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      stop();
    }, options);
  }

  function highlight(row: HTMLElement, reducedMotion: boolean) {
    clearHighlight.current?.();
    row.dataset.reordered = '';
    const timer = window.setTimeout(() => clearHighlight.current?.(), reducedMotion ? 700 : 2000);
    clearHighlight.current = () => {
      window.clearTimeout(timer);
      delete row.dataset.reordered;
      clearHighlight.current = null;
    };
  }

  function onPointerDown(event: ReactPointerEvent<HTMLOListElement>) {
    if (!event.isPrimary || event.button !== 0 || active.current || isBusy?.()) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const row = target.closest<HTMLLIElement>('li');
    const items = event.currentTarget;
    if (!row || row.parentElement !== items || items.children.length < 2) return;
    const grip = target.closest('[data-reorder-grip]');
    const action = target.closest(INTERACTIVE);
    if (target.closest('[data-reorder-detail]')) return;
    if (grip && action?.getAttribute('aria-expanded') === 'true') return;
    if (!grip && (!rowSurface || event.pointerType === 'touch' || (action && !action.matches(rowSurface)))) return;
    trackPointer(event, row, items, dialog?.current);
  }

  function trackPointer(event: ReactPointerEvent, row: HTMLElement, items: HTMLOListElement, modal?: HTMLDialogElement | null) {
    const scroller = modal ?? document.documentElement;
    const pointerId = event.pointerId;
    const start = pointOf(event);
    const pressedRow = row.getBoundingClientRect();
    const focused = document.activeElement;
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    const originalBlockSize = scroller.style.blockSize;
    let drag: Gesture | undefined;
    let animation: Animation | undefined;
    let ended = false;
    active.current = { cancel: () => finish() };

    // Focus remains where it was when a mouse or pen press becomes a drag.
    // A press below the drag threshold still allows click and keyboard activation.
    if (event.pointerType !== 'touch') event.preventDefault();

    function stopTracking() {
      listeners.abort();
      if (items.hasPointerCapture(pointerId)) items.releasePointerCapture(pointerId);
      if (drag) cancelAnimationFrame(drag.frame);
      document.documentElement.classList.remove('list-reorder-grabbing');
    }

    function clearPreview(current: Gesture) {
      delete items.dataset.dragging;
      showSlot(current, current.index);
    }

    function restoreLayout(current: Gesture) {
      const scroll = scroller.scrollTop;
      clearPreview(current);
      delete scroller.dataset.reordering;
      if (modal) scroller.style.blockSize = originalBlockSize;
      scroller.scrollTop = scroll;
    }

    function finish(confirmed = false) {
      if (ended) return;
      ended = true;
      stopTracking();
      animation?.cancel();
      active.current = null;
      landing.current = null;
      if (!drag) return;

      restoreLayout(drag);
      delete drag.source.dataset.dragSource;
      drag.copy.remove();
      if ((!modal || modal.open) && document.activeElement === document.body &&
          focused instanceof HTMLElement && (modal ?? items).contains(focused)) {
        focused.focus({ preventScroll: true });
      }
      if (confirmed) highlight(drag.source, matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function pickUp(point: Point) {
      if (row.parentElement !== items || items.children.length < 2 || isBusy?.()) {
        finish();
        return;
      }
      const copy = makeCopy(row, pressedRow.width);
      // Keep the modal centred in the same place while hiding expanded row details
      // and while a save clears its feedback message.
      if (modal) scroller.style.blockSize = `${modal.getBoundingClientRect().height}px`;
      scroller.dataset.reordering = '';
      items.dataset.dragging = '';
      const scroll = scroller.scrollTop;
      const elements = [...items.children] as HTMLElement[];
      const index = elements.indexOf(row);
      const rows = elements.map(element => {
        const bounds = element.getBoundingClientRect();
        return { element, midpoint: bounds.top + bounds.height / 2 + scroll };
      });
      const stride = row.getBoundingClientRect().height + parseFloat(getComputedStyle(items).rowGap);
      drag = {
        rows, source: row, index, slot: index, shownSlot: index, stride, copy, point, frame: 0,
        offset: { x: start.x - pressedRow.left, y: start.y - pressedRow.top },
      };
      active.current!.rows = rows;
      updateCopy(drag);
      (modal ?? document.body).append(copy);
      row.dataset.dragSource = '';
      document.documentElement.classList.add('list-reorder-grabbing');
      document.getSelection()?.removeAllRanges();
      suppressReleaseClick();
      items.setPointerCapture(pointerId);
    }

    function updateCopy(current: Gesture) {
      const { point, offset, copy } = current;
      copy.style.transform = translate(point.x - offset.x, point.y - offset.y);
    }

    function previewSlot(current: Gesture) {
      const scrollerTop = modal ? modal.getBoundingClientRect().top + modal.clientTop : 0;
      const top = modal ? scrollerTop : pageViewportTop?.() ?? 0;
      return preview(current, items, scroller.scrollTop, top, scrollerTop + scroller.clientHeight);
    }

    function updateSlot() {
      if (!drag) return;
      cancelAnimationFrame(drag.frame);
      const viewport = previewSlot(drag);
      if (!viewport) return;
      const zone = Math.min(SCROLL_ZONE, (viewport.bottom - viewport.top) / 2);
      if (zone <= 0) return;
      const fromTop = viewport.clippedAbove ? drag.point.y - viewport.top : Infinity;
      const fromBottom = viewport.clippedBelow ? viewport.bottom - drag.point.y : Infinity;
      const edge = Math.min(fromTop, fromBottom);
      if (edge >= zone) return;
      const upwards = fromTop < fromBottom;
      // Stop at the list edge so a stationary pointer remains inside the drop area.
      const remaining = upwards ? viewport.clippedAbove : viewport.clippedBelow;
      const step = Math.min(Math.floor(remaining), Math.ceil(MAX_SCROLL_STEP * (1 - edge / zone)));
      if (step <= 0) return;
      drag.frame = requestAnimationFrame(() => {
        const before = scroller.scrollTop;
        scroller.scrollTop += upwards ? -step : step;
        if (scroller.scrollTop !== before) updateSlot();
      });
    }

    function move(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      const point = pointOf(event);
      if (!drag && Math.hypot(point.x - start.x, point.y - start.y) >= PICKUP_DISTANCE) pickUp(point);
      if (!drag) return;
      event.preventDefault();
      drag.point = point;
      updateCopy(drag);
      updateSlot();
    }

    function glide(current: Gesture, changed: boolean) {
      // The modal recentres when a draft or status returns after placement.
      // Measure the landing with that final layout already restored.
      restoreLayout(current);
      if (!current.source.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        finish(changed);
        return;
      }
      const { left, top } = current.source.getBoundingClientRect();
      const from = current.copy.style.transform;
      const to = translate(left, top);
      current.copy.style.transform = to;
      animation = current.copy.animate([{ transform: from }, { transform: to }], {
        duration: LANDING_MS, easing: 'cubic-bezier(.2, .8, .2, 1)',
      });
      void animation.finished.then(() => finish(changed), () => finish());
    }

    async function release(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      const current = drag;
      if (!current) {
        finish();
        return;
      }

      current.point = pointOf(event);
      updateCopy(current);
      if (!previewSlot(current)) {
        finish();
        return;
      }
      stopTracking();
      delete active.current!.rows;
      const { index, slot, rows } = current;
      if (index === slot) {
        glide(current, false);
        return;
      }

      const scroll = scroller.scrollTop;
      let ready = false;
      landing.current = () => {
        // React moves the real rows after the save. Read the destination only
        // after the updated layout has committed, with the preview cleared.
        if (!ready && rows.every(({ element }, index) => items.children[index] === element)) return;
        clearPreview(current);
        scroller.scrollTop = scroll;
        if (!ready) return;
        landing.current = null;
        glide(current, true);
      };
      try {
        if (!await moveItem.current(index, slot)) {
          finish();
          return;
        }
        if (!ended) {
          ready = true;
          renderSavedOrder(value => value + 1);
        }
      } catch {
        finish();
      }
    }

    function cancelPointer(event: PointerEvent) {
      if (event.pointerId === pointerId) finish();
    }

    window.addEventListener('pointermove', move, { ...options, passive: false });
    window.addEventListener('pointerup', release, options);
    window.addEventListener('pointercancel', cancelPointer, options);
    window.addEventListener('lostpointercapture', event => {
      if (event.target === items) cancelPointer(event);
    }, options);
    window.addEventListener('blur', () => finish(), { signal: listeners.signal });
    window.addEventListener('resize', () => finish(), options);
    window.addEventListener('popstate', () => finish(), options);
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        if (drag) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        finish();
      }
    }, options);
    (modal ?? window).addEventListener('scroll', updateSlot, { passive: true, signal: listeners.signal });
  }

  return onPointerDown;
}
