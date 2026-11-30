import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { applyTheme, initialTheme } from './lib/theme.ts';
import '@fontsource-variable/mulish';
import './styles.css';

// Set the theme before the first render so there is no flash of the wrong colours.
applyTheme(initialTheme());

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
