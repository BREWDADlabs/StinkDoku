import { useEffect, useState } from 'preact/hooks';

/** False only when the browser says it is offline; a missing navigator counts as online. */
export const isOnline = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

/** Whether the device is online: read on every render, and the screen redraws when the browser says the connection came or went. */
export function useOnline(): { online: boolean; recheck: () => void } {
  const [, setTick] = useState(0);
  const read = (): void => setTick((n) => n + 1);
  useEffect(() => {
    window.addEventListener('online', read);
    window.addEventListener('offline', read);
    return () => {
      window.removeEventListener('online', read);
      window.removeEventListener('offline', read);
    };
  }, []);
  return { online: isOnline(), recheck: read };
}
