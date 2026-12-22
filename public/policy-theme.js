// These standalone pages share the app's workspace without loading React.
// Read the preference before the first paint, then wire up the header.
(() => {
  const key = 'lrstat.workspace.v1';
  const themes = ['system', 'dark', 'light'];
  const names = { system: 'System', dark: 'Dark', light: 'Light' };
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const scheme = document.querySelector('meta[name="color-scheme"]');

  function readWorkspace() {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      // A denied read or invalid workspace must leave the page usable.
    }
  }

  let theme;
  function apply(preference) {
    theme = themes.includes(preference) ? preference : 'system';
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
    scheme.content = theme === 'system' ? 'light dark' : theme;
  }

  apply(readWorkspace()?.theme);
  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.getElementById('theme-toggle');
    const icons = toggle.querySelectorAll('[data-theme-icon]');
    const next = () => themes[(themes.indexOf(theme) + 1) % themes.length];

    function syncButton() {
      for (const icon of icons) {
        // SVG elements do not expose HTMLElement.hidden.
        icon.toggleAttribute('hidden', icon.dataset.themeIcon !== theme);
      }
      const current = theme === 'system' ? `System (${media.matches ? 'Dark' : 'Light'})` : names[theme];
      toggle.setAttribute('aria-label', `Theme: ${current}. Switch to ${names[next()]}`);
      toggle.title = `Theme: ${current} (click for ${names[next()]})`;
    }

    syncButton();
    toggle.addEventListener('click', async () => {
      apply(next());
      syncButton();
      // Read again to retain edits made in another tab. Never create a
      // partial workspace here or overwrite one that failed to parse.
      const preference = theme;
      const save = () => {
        const workspace = readWorkspace();
        if (workspace) localStorage.setItem(key, JSON.stringify({ ...workspace, theme: preference }));
      };
      try {
        await window.withWorkspaceLock(save);
      } catch {
        // Keep the selected theme for this visit if storage is full.
      }
    });
    media.addEventListener('change', syncButton);
    window.addEventListener('storage', event => {
      if (event.key !== key && event.key !== null) return;
      apply(readWorkspace()?.theme);
      syncButton();
    });
  });
})();
