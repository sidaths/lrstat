import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyThemeToDocument,
  nextThemePreference,
  parseThemePreference,
  resolveTheme,
  subscribeSystemTheme,
} from '../theme';
import { createDefaultWorkspace } from '../workspaceStore';

describe('theme utilities', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses theme preferences with fallback support', () => {
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('invalid')).toBe('system');
    expect(parseThemePreference(undefined)).toBe('system');
    expect(parseThemePreference('invalid', 'dark')).toBe('dark');
  });

  it('resolves all theme preference and system theme combinations', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('system', 'light')).toBe('light');
    expect(resolveTheme('light', 'dark')).toBe('light');
    expect(resolveTheme('light', 'light')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');
    expect(resolveTheme('dark', 'dark')).toBe('dark');
  });

  it('cycles theme preference from system to dark to light', () => {
    expect(nextThemePreference('system')).toBe('dark');
    expect(nextThemePreference('dark')).toBe('light');
    expect(nextThemePreference('light')).toBe('system');
  });

  it('defaults new workspaces to the system theme', () => {
    const ws = createDefaultWorkspace();
    expect(ws.theme).toBe('system');
  });

  it('applies theme preference to documentElement dataset and meta color-scheme', () => {
    const meta = { name: 'color-scheme', content: 'light dark' };
    const root = { dataset: {} as Record<string, string | undefined> };
    const mockDocument = {
      documentElement: root,
      head: { appendChild: vi.fn() },
      querySelector: vi.fn(() => meta),
      createElement: vi.fn(() => meta),
    };
    vi.stubGlobal('document', mockDocument);

    applyThemeToDocument('light');
    expect(root.dataset.theme).toBe('light');
    expect(meta.content).toBe('light');

    applyThemeToDocument('dark');
    expect(root.dataset.theme).toBe('dark');
    expect(meta.content).toBe('dark');

    applyThemeToDocument('system');
    expect('theme' in root.dataset).toBe(false);
    expect(meta.content).toBe('light dark');
  });

  it('subscribes and unsubscribes to OS matchMedia change events', () => {
    const listeners: Array<(ev: { matches: boolean }) => void> = [];
    const addEventListener = vi.fn((_event: string, cb: (ev: { matches: boolean }) => void) => {
      listeners.push(cb);
    });
    const removeEventListener = vi.fn((_event: string, cb: (ev: { matches: boolean }) => void) => {
      const idx = listeners.indexOf(cb);
      if (idx >= 0) listeners.splice(idx, 1);
    });
    const matchMedia = vi.fn(() => ({
      matches: true,
      addEventListener,
      removeEventListener,
    }));
    vi.stubGlobal('window', { matchMedia });

    const onChange = vi.fn();
    const unsubscribe = subscribeSystemTheme(onChange);

    expect(matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    expect(addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(listeners).toHaveLength(1);

    listeners[0]?.({ matches: false });
    expect(onChange).toHaveBeenCalledWith('light');

    listeners[0]?.({ matches: true });
    expect(onChange).toHaveBeenCalledWith('dark');

    unsubscribe();
    expect(removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(listeners).toHaveLength(0);
  });
});
