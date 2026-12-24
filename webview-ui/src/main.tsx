import './index.css';
// Bundled by Vite into the SPA's own CSS — the standalone server must serve
// every asset itself (no CDN).
import '@xterm/xterm/css/xterm.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App.tsx';
import { initMailSetting } from './characters/mailSetting.js';
import { localhostUrl } from './localhostUrl.js';
import { isBrowserRuntime } from './runtime';

async function main() {
  // An old bookmark at 127.0.0.1 moves to localhost before anything starts.
  const moved = isBrowserRuntime ? localhostUrl(window.location.href) : null;
  if (moved) {
    window.location.replace(moved);
    return;
  }
  // How handed-over work shows, as this browser keeps it (Settings).
  initMailSetting();
  // browserMock is for Vite dev mode only (UI prototyping without a server).
  // In standalone server mode, assets are loaded server-side and sent over WebSocket.
  if (isBrowserRuntime && import.meta.env.DEV) {
    const { initBrowserMock } = await import('./browserMock.js');
    await initBrowserMock();
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

main().catch(console.error);
