import { useEffect, useRef, useState, type PointerEvent } from 'react';

interface DropTarget {
  id: string;
  position: 'before' | 'after';
  axis: 'inline' | 'block';
}

interface Drag {
  id: string;
  pointerId: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  active: boolean;
  target: DropTarget | null;
  frame: number;
}

function targetCard(drag: Drag): DropTarget | null {
  const slot = document.elementFromPoint(drag.x, drag.y)?.closest<HTMLElement>('[data-board-card]');
  const id = slot?.dataset.boardCard;
  if (!slot || !id || id === drag.id) return null;
  const rect = slot.getBoundingClientRect();
  const besideAnother = rect.width < (slot.parentElement?.clientWidth ?? 0);
  const before = besideAnother ? drag.x < rect.left + rect.width / 2 : drag.y < rect.top + rect.height / 2;
  return { id, position: before ? 'before' : 'after', axis: besideAnother ? 'inline' : 'block' };
}

export function useCardLayoutDrag(reorder: (id: string, target: DropTarget) => void) {
  const drag = useRef<Drag | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);

  function clear() {
    if (drag.current) cancelAnimationFrame(drag.current.frame);
    drag.current = null;
    setTarget(null);
  }

  useEffect(() => () => {
    if (drag.current) cancelAnimationFrame(drag.current.frame);
  }, []);

  function track() {
    const current = drag.current;
    if (!current?.active) return;
    const edge = 64;
    if (current.y >= 0 && current.y < edge) window.scrollBy(0, -12);
    if (current.y > innerHeight - edge && current.y <= innerHeight) window.scrollBy(0, 12);
    const previous = current.target;
    current.target = targetCard(current);
    if (current.target?.id !== previous?.id || current.target?.position !== previous?.position ||
        current.target?.axis !== previous?.axis) {
      setTarget(current.target);
    }
    current.frame = requestAnimationFrame(track);
  }

  return {
    target,
    handle: (id: string) => ({
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const { clientX: x, clientY: y, pointerId } = event;
        drag.current = { id, pointerId, x, y, startX: x, startY: y, active: false, target: null, frame: 0 };
        event.currentTarget.setPointerCapture(pointerId);
      },
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        current.x = event.clientX;
        current.y = event.clientY;
        if (current.active || Math.hypot(current.x - current.startX, current.y - current.startY) < 8) return;
        current.active = true;
        track();
      },
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        current.x = event.clientX;
        current.y = event.clientY;
        const destination = current.active && targetCard(current);
        clear();
        if (destination) reorder(id, destination);
      },
      onLostPointerCapture: clear,
    }),
  };
}
