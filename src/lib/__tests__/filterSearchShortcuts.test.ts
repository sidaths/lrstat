import { expect, it } from 'vitest';
import { filterSearchShortcuts } from '../filterSearchShortcuts';

const plain = { altKey: false, ctrlKey: false, shiftKey: false, metaKey: false };
const shortcuts = {
  'Control+Shift+Space': { ...plain, key: ' ', ctrlKey: true, shiftKey: true },
  'Control+Shift+F': { ...plain, key: 'F', ctrlKey: true, shiftKey: true },
  '/': { ...plain, key: '/' },
  'Meta+K': { ...plain, key: 'k', metaKey: true },
};

it.each([
  ['MacIntel', 'Chrome/151.0', 'Control+Shift+Space Control+Shift+F / Meta+K'],
  ['MacIntel', 'Version/26.0 Safari/605.1.15', 'Control+Shift+Space Control+Shift+F / Meta+K'],
  ['MacIntel', 'Firefox/159.0', 'Control+Shift+Space Control+Shift+F'],
  ['Win32', 'Chrome/151.0 Edg/151.0', 'Control+Shift+Space Control+Shift+F /'],
  ['Win32', 'Firefox/158.0', 'Control+Shift+Space Control+Shift+F'],
  ['Win32', 'Firefox/159.0', 'Control+Shift+Space'],
  ['Linux x86_64', 'Firefox/160.0', 'Control+Shift+Space'],
  ['Linux x86_64', 'Chrome/151.0 OPR/124.0', 'Control+Shift+Space Control+Shift+F'],
  ['Linux x86_64', 'Mozilla/5.0 (X11; CrOS x86_64) Chrome/151.0', 'Control+Shift+F /'],
])('advertises only working shortcuts on %s with %s', (platform, userAgent, enabled) => {
  const bindings = filterSearchShortcuts({ platform, userAgent });
  expect(bindings.aria).toBe(enabled);
  expect(bindings.applyShortcut).toBe(platform === 'MacIntel' ? '⌘ Enter' : 'Ctrl Enter');
  for (const [name, event] of Object.entries(shortcuts)) {
    expect(bindings.matches(event)).toBe(enabled.split(' ').includes(name));
  }
});

it('handles shifted slash and Caps Lock without intercepting Find, Siri or other combinations', () => {
  const { matches, title } = filterSearchShortcuts({ platform: 'MacIntel', userAgent: 'Safari/605.1' });
  expect(title).toBe('Search filters (⌃⇧Space, ⌃⇧F, /, ⌘K)');
  expect(matches({ ...plain, key: '/', shiftKey: true })).toBe(true);
  expect(matches({ ...shortcuts['Control+Shift+F'], key: 'f' })).toBe(true);
  expect(matches({ ...shortcuts['Meta+K'], key: 'K' })).toBe(true);
  for (const event of [
    { key: 'f' }, { key: 'f', ctrlKey: true }, { key: 'f', metaKey: true },
    { key: ' ', metaKey: true, shiftKey: true }, { key: ' ', ctrlKey: true },
    { key: '/', metaKey: true }, { key: '/', ctrlKey: true }, { key: '/', altKey: true },
    { key: 'k', ctrlKey: true }, { key: 'k', metaKey: true, shiftKey: true },
    { key: 'F', ctrlKey: true, altKey: true, shiftKey: true },
  ]) expect(matches({ ...plain, ...event })).toBe(false);
});
