/**
 * Registers the offline worker that `vite.config.ts` emits into the build.
 *
 * Only production builds ship `sw.js`, and registration is deliberately
 * best-effort: offline support is an enhancement, so a browser or a native
 * shell that refuses the worker (Electron's `app://` protocol, for instance)
 * keeps running exactly as before.
 */
export function registerOfflineWorker(): void {
  if (!import.meta.env.PROD || typeof window === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;

  const base = import.meta.env.BASE_URL || '/';

  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => {
      // No offline cache this session; the app still works while it has network.
    });
  });
}
