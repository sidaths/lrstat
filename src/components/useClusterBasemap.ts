import { useEffect, useState } from 'react';
import {
  fetchOpenFreeMapStyle, getOpenFreeMapStyleUrl, type OpenFreeMapResult,
} from '../lib/gpsMapUtils';
import type { ResolvedTheme } from '../types/photo';

// Connectivity controls street detail only. The camera, cluster query and
// selected bounds can all stay live while the optional style is loading.
export function useClusterBasemap(enabled: boolean, theme: ResolvedTheme) {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [result, setResult] = useState<OpenFreeMapResult | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const connect = () => setOnline(true);
    const disconnect = () => {
      setOnline(false);
      setResult(null);
    };
    window.addEventListener('online', connect);
    window.addEventListener('offline', disconnect);
    return () => {
      window.removeEventListener('online', connect);
      window.removeEventListener('offline', disconnect);
    };
  }, []);

  useEffect(() => {
    setResult(null);
    if (!enabled || !online) return;
    const controller = new AbortController();
    const { signal } = controller;
    void fetchOpenFreeMapStyle(getOpenFreeMapStyleUrl(theme), { signal }).then(response => {
      if (!signal.aborted) setResult(response);
    });
    return () => controller.abort();
  }, [enabled, online, theme, attempt]);

  return {
    style: enabled && online && result?.ok ? result.style : undefined,
    loading: enabled && online && result === null,
    canRetry: enabled && online && result?.ok === false,
    retry: () => setAttempt(n => n + 1),
    onNetworkError: () => setResult({ ok: false, reason: 'network' }),
  };
}
