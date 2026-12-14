import './style.css';
import { registerSW } from 'virtual:pwa-register';

// a newly deployed version replaces the cached one and the page reloads itself
registerSW({ immediate: true });
// right button rotates the view: never let the browser menu open (capture phase, before anything else sees it)
window.addEventListener('contextmenu', (e) => {
  if (!(e.target as Element | null)?.closest?.('input, textarea')) e.preventDefault();
}, { capture: true });
import { createApp } from './ui/app';
import { idbStore } from './ui/session';
import { WorkerBackend } from './ui/backend';
import { Viewport } from './ui/viewport';

const backend = new WorkerBackend(new Worker(new URL('./worker/geom.worker.ts', import.meta.url), { type: 'module' }));
createApp(document.getElementById('app')!, { backend, viewport: (host) => new Viewport(host), store: idbStore() });
