// Registers the service worker (web only, by hand, never from an inline script) and tracks an update that is waiting.
// No skipWaiting on install: the page shows "Update ready", and on tap tells the waiting worker to take over and reloads.
import { signal } from '@preact/signals';
import { isNative } from './native';

/** True when a new version has installed and is waiting for the player to reload. */
export const updateReady = signal(false);

interface RegistrationLike {
  waiting: ServiceWorker | null;
  installing: ServiceWorker | null;
  addEventListener(type: 'updatefound', fn: () => void): void;
}
export interface SwContainer {
  controller: ServiceWorker | null;
  register(url: string): Promise<RegistrationLike>;
  addEventListener(type: 'controllerchange', fn: () => void): void;
}

let waiting: ServiceWorker | null = null;

function watch(reg: RegistrationLike, container: SwContainer): void {
  // An update is a worker that installs while an older one already controls the page (the first install is not one).
  const note = (worker: ServiceWorker | null): void => {
    if (worker && container.controller) {
      waiting = worker;
      updateReady.value = true;
    }
  };
  const track = (worker: ServiceWorker | null): void => worker?.addEventListener('statechange', () => worker.state === 'installed' && note(worker));
  // A worker that is already waiting or still installing when the page gets here (the update began before this ran) counts too.
  note(reg.waiting);
  track(reg.installing);
  reg.addEventListener('updatefound', () => track(reg.installing));
}

/** Registers ./sw.js. Does nothing on the native apps or where service workers do not exist. */
export async function registerServiceWorker(container: SwContainer | undefined = typeof navigator === 'undefined' ? undefined : (navigator.serviceWorker as unknown as SwContainer | undefined)): Promise<boolean> {
  if (isNative || !container) return false;
  try {
    watch(await container.register('./sw.js'), container);
    return true;
  } catch {
    return false; // the game works without it
  }
}

/** "Reload" on the update bar: the waiting worker takes over, then the page loads again once. */
export function applyUpdate(container: SwContainer | undefined = typeof navigator === 'undefined' ? undefined : (navigator.serviceWorker as unknown as SwContainer | undefined), reload: () => void = () => location.reload()): void {
  if (!container || !waiting) return reload();
  let done = false;
  container.addEventListener('controllerchange', () => {
    if (done) return;
    done = true;
    reload();
  });
  waiting.postMessage('skip-waiting');
  // Another tab may already have switched the worker, so no change is coming: load again anyway after a moment.
  setTimeout(() => {
    if (done) return;
    done = true;
    reload();
  }, 2000);
}
