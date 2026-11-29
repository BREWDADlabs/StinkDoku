// Debounced saving: many small changes (a swipe, rapid taps) become one write 300 ms after the last.
// flush() writes at once (used on pause, background and finish).
export const SAVE_DELAY_MS = 300;

export interface Persister {
  schedule(): void;
  flush(): void;
  pending(): boolean;
  cancel(): void;
}

export function createPersister(write: () => void, delay = SAVE_DELAY_MS): Persister {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    schedule() {
      clear();
      timer = setTimeout(() => {
        timer = null;
        write();
      }, delay);
    },
    flush() {
      if (timer === null) return;
      clear();
      write();
    },
    pending: () => timer !== null,
    cancel: clear,
  };
}
