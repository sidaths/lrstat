import type { ResolvedTheme, ThemePreference } from '../types/photo';

export const WORKSPACE_STORAGE_KEY = 'shotstats.workspace.v1';
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

export function parseThemePreference(
  value: unknown,
  fallback: ThemePreference = 'system'
): ThemePreference {
  if (value === 'system' || value === 'light' || value === 'dark') {
    return value;
  }
  return fallback;
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'dark';
  }
  return window.matchMedia(DARK_MEDIA_QUERY).matches ? 'dark' : 'light';
}

export function resolveTheme(
  preference: ThemePreference,
  systemTheme: ResolvedTheme
): ResolvedTheme {
  return preference === 'system' ? systemTheme : preference;
}

export function nextThemePreference(current: ThemePreference): ThemePreference {
  if (current === 'system') return 'dark';
  if (current === 'dark') return 'light';
  return 'system';
}

export function applyThemeToDocument(preference: ThemePreference): void {
  if (typeof document === 'undefined') return;

  const root = document.documentElement;
  if (preference === 'system') {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = preference;
  }

  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta && document.head) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.appendChild(meta);
  }
  if (meta) {
    meta.content = preference === 'system' ? 'light dark' : preference;
  }
}

export function subscribeSystemTheme(onChange: (theme: ResolvedTheme) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }

  const mql = window.matchMedia(DARK_MEDIA_QUERY);
  const handler = (event: MediaQueryListEvent) => {
    onChange(event.matches ? 'dark' : 'light');
  };

  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }

  const legacyMql = mql as MediaQueryList & {
    addListener?: (cb: (ev: MediaQueryListEvent) => void) => void;
    removeListener?: (cb: (ev: MediaQueryListEvent) => void) => void;
  };
  if (typeof legacyMql.addListener === 'function') {
    legacyMql.addListener(handler);
    return () => legacyMql.removeListener?.(handler);
  }

  return () => {};
}
