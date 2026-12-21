import './ui/style.css';
import { App, showError } from './ui/app';
import { initLayout } from './ui/device';
import { installTouchHints } from './ui/hints';

initLayout();
installTouchHints();
const app = new App(document.getElementById('app')!);
app.start().catch(showError);
window.addEventListener('unhandledrejection', (e) => void showError(e.reason));

// Offline-Betrieb und Installation als App (nur im gebauten Spiel, nicht im Entwicklungsserver).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Ohne Service Worker läuft das Spiel trotzdem, nur nicht offline.
    });
  });
}
