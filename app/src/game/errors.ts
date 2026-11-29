// The last 50 errors, kept in memory only (never sent anywhere; the tester menu can show and copy them).
export const MAX_ERRORS = 50;

export interface ErrorRecord {
  time: number;
  source: string;
  message: string;
  stack?: string;
}

const buffer: ErrorRecord[] = [];

function describe(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) return { message: error.message, stack: error.stack };
  if (typeof error === 'string') return { message: error };
  try {
    return { message: JSON.stringify(error) ?? String(error) };
  } catch {
    // JSON cannot hold a loop or a BigInt. This runs inside the error handlers, so it must never throw itself.
    return { message: String(error) };
  }
}

export function recordError(error: unknown, source = 'app', now: number = Date.now()): void {
  buffer.push({ time: now, source, ...describe(error) });
  if (buffer.length > MAX_ERRORS) buffer.splice(0, buffer.length - MAX_ERRORS);
}

export const lastErrors = (): readonly ErrorRecord[] => [...buffer];

export function clearErrors(): void {
  buffer.length = 0;
}

/** Records uncaught errors and unhandled promise rejections. Returns a function that removes the listeners. */
export function installGlobalErrorHandlers(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window): () => void {
  const onError = (e: Event): void => recordError((e as ErrorEvent).error ?? (e as ErrorEvent).message, 'window');
  const onRejection = (e: Event): void => recordError((e as PromiseRejectionEvent).reason, 'promise');
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
