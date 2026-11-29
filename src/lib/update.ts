import { ui } from './ui.ts'

/**
 * Install the waiting version and reload. The normal route is the service worker's own skip-waiting. If the page has not
 * reloaded a few seconds later (another tab holding the old worker, a worker stuck in "installing"), fall back to removing
 * the worker and its caches and reloading from the network. Guest data and queued scans live in IndexedDB and are not touched.
 */
export async function applyUpdate() {
  const reg = await navigator.serviceWorker?.getRegistration()
  reg?.waiting?.postMessage({ type: 'SKIP_WAITING' })
  const fallback = setTimeout(() => {
    if (!navigator.onLine) return
    void (async () => {
      try {
        const regs = (await navigator.serviceWorker?.getRegistrations()) ?? []
        await Promise.all(regs.map((r) => r.unregister()))
        await Promise.all((await caches.keys()).map((k) => caches.delete(k)))
      } finally {
        location.reload()
      }
    })()
  }, 3000)
  try {
    await ui.get().updateSW?.(true)
  } catch {
    // the fallback above takes over
  }
  void fallback
}
