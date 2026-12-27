import { useSyncExternalStore } from 'react';
import { formatLocalDay } from './dateFilters';

const listeners = new Set<() => void>();
let timer: number | undefined;
let observedDay: string | undefined;

function refresh() {
  window.clearTimeout(timer);
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  timer = window.setTimeout(refresh, midnight.getTime() - now.getTime());
  const day = formatLocalDay(now);
  if (day === observedDay) return;
  observedDay = day;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.clearTimeout(timer);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}

const currentDay = () => formatLocalDay(new Date());
const noDay = () => undefined;
const noSubscription = () => () => {};

export function useLocalDay(enabled: boolean): string | undefined {
  return useSyncExternalStore(enabled ? subscribe : noSubscription, enabled ? currentDay : noDay, noDay);
}
