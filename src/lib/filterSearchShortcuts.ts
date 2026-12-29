type Key = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>;

// Browsers don't expose their reserved keys. Keep the documented conflicts
// here so the button, accessibility metadata and key handler always agree.
export function filterSearchShortcuts(
  { platform, userAgent }: Pick<Navigator, 'platform' | 'userAgent'>, slashEnabled = true,
) {
  const apple = /Mac|iPhone|iPad|iPod/.test(platform);
  const firefox = /\b(?:Firefox|FxiOS)\/(\d+)/.exec(userAgent);
  const opera = /\b(?:OPR|Opera)\//.test(userAgent);
  const chromeOS = /\bCrOS\b/.test(userAgent);
  // Firefox 159 moved Extensions and Themes to Ctrl+Shift+F on Windows and Linux.
  const extensions = firefox && !apple && !/Android/.test(userAgent) && Number(firefox[1]) >= 159;
  // Firefox Quick Find and Opera's advanced Find on Page both use slash.
  const supportsSlash = !firefox && !opera;
  const bindings = [
    { id: 'Control+Shift+Space', label: apple ? '⌃⇧Space' : 'Ctrl+Shift+Space', enabled: !chromeOS },
    { id: 'Control+Shift+F', label: apple ? '⌃⇧F' : 'Ctrl+Shift+F', enabled: !extensions },
    { id: '/', label: '/', enabled: supportsSlash && slashEnabled },
    { id: 'Meta+K', label: '⌘K', enabled: apple && !firefox },
  ].filter(binding => binding.enabled);
  const keys = bindings.map(binding => binding.id);

  return {
    supportsSlash,
    applyShortcut: apple ? '⌘ Enter' : 'Ctrl Enter',
    aria: keys.join(' '),
    title: 'Search filters (' + bindings.map(binding => binding.label).join(', ') + ')',
    matches({ key, ctrlKey, altKey, shiftKey, metaKey }: Key) {
      if (altKey) return false;
      if (metaKey) return !ctrlKey && !shiftKey && key.toLowerCase() === 'k' && keys.includes('Meta+K');
      // Some layouts require Shift to type a slash.
      if (!ctrlKey) return key === '/' && keys.includes('/');
      if (!shiftKey) return false;
      return key === ' ' ? keys.includes('Control+Shift+Space')
        : key.toLowerCase() === 'f' && keys.includes('Control+Shift+F');
    },
  };
}
