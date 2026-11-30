export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'cq-theme';

/** Light is the brand default; a saved choice wins. Storage can be unavailable, so never throw. */
export function initialTheme(): Theme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Private mode or blocked storage: the choice just won't be remembered.
  }
}
