// Capture beforeinstallprompt BEFORE anything else (Android Chrome fires it early).
import './pwaInstallCapture.js';
// Mark installed PWA (standalone) — document scroll is unreliable there.
import './pwaDisplayMode.js';

import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { restoreLastStandaloneRouteOnBoot } from './sync/lastStandaloneRoute';
import './styles.css';

// PWA start_url is always "/". Rewrite to last solo milty before React mounts
// so stale room "connecting" flags cannot race-clear the path first.
restoreLastStandaloneRouteOnBoot();

registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    // Kick SW activation — Chrome often fires beforeinstallprompt only after control.
    registration?.update?.().catch(() => {});
  },
  // PWA often keeps a stale precache; force one reload when a new build is ready.
  onNeedRefresh() {
    window.location.reload();
  },
});

// Browsers cache favicons aggressively — force the tab icon once per load.
(() => {
  const href = `/favicon.ico?v=11`;
  let link = document.querySelector("link[rel='icon']");
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.type = 'image/x-icon';
  link.href = href;
})();

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
