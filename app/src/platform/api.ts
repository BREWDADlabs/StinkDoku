// The Worker API client. On the wire: `Authorization: Device <id>.<key>`,
// an 8 s timeout, a GET-only failover to the fallback origin, one identity recovery per request when the
// server answers 401 bad_auth (never for DELETE), and the plain-language error helpers.
import { API_BASE, FALLBACK_API_BASE, PRIMARY_API_BASE } from './config';
import { platform } from './native';
import { clearCreds as clearStoredCreds, identityLost, loadCreds, saveCreds as saveStoredCreds, type DeviceCreds } from './save';

export { loadCreds };
export const saveCreds = (creds: DeviceCreds): boolean => saveStoredCreds(creds);
const TIMEOUT_MS = 8000;

export class ApiError extends Error {
  code: string;
  status: number;
  body: unknown = null;
  constructor(code: string, message?: string, status?: number) {
    super(message || code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status || 0;
  }
}

// Called after this device was given a new online identity. The game uses it to re-send its whole progress. `lost` is
// true when the server no longer knew an earlier identity, and false for a player going online for the first time.
type IdentityResetHandler = (creds: DeviceCreds, lost: boolean) => void;
let identityResetHandler: IdentityResetHandler | null = null;
export function onIdentityReset(handler: IdentityResetHandler | null): void {
  identityResetHandler = typeof handler === 'function' ? handler : null;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  timeout?: number;
  recovered?: boolean;
}

// The server answers 401 bad_auth when it does not know this device any more (unlinked or deleted from another
// device). Drop the credential and register a fresh identity; local progress is kept and synced to it.
// Concurrent callers share one registration. Resolves to the new credential, or null when registering failed.
let recovering: Promise<DeviceCreds | null> | null = null;
export function recoverIdentity(): Promise<DeviceCreds | null> {
  if (!recovering) {
    recovering = (async () => {
      clearStoredCreds('bad_auth');
      try {
        return await ensureDevice(null, platform); // a new identity also tells the sync to start from zero
      } catch {
        return null;
      }
    })().finally(() => {
      recovering = null;
    });
  }
  return recovering;
}

/** One request, answer and body both read under the same timer: a reply whose body stalls is a dead request too. */
async function send(base: string, path: string, init: RequestInit, timeout: number): Promise<{ response: Response; text: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(base + path, { ...init, signal: controller.signal });
    return { response, text: await response.text() };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function readBody(text: string): { error?: string; message?: string } & Record<string, unknown> | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function request<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true, timeout = TIMEOUT_MS, recovered = false } = opts;
  const headers: Record<string, string> = {};
  let sentCreds = false;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const creds = loadCreds();
    if (creds && creds.deviceId) {
      headers.Authorization = `Device ${creds.deviceId}.${creds.deviceKey}`;
      sentCreds = true;
    }
  }
  // Failover: only idempotent GETs may retry against the fallback origin. Writes (especially the destructive
  // DELETE) are never replayed against a second host, and a debug override is never failed over.
  const bases = [API_BASE];
  if (method === 'GET' && API_BASE === PRIMARY_API_BASE) bases.push(FALLBACK_API_BASE);
  let answer: { response: Response; text: string } | null = null;
  for (const base of bases) {
    answer = await send(base, path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }, timeout);
    if (answer) break;
  }
  if (!answer) throw new ApiError('network', 'Dragons need internet to race — practice instead!', 0);
  const { response } = answer;
  const data = readBody(answer.text);
  // One recovery per request, and never for DELETE: "Delete my data" on an identity that is already gone must
  // not create a new one just to delete it.
  if (response.status === 401 && data && data.error === 'bad_auth' && sentCreds && !recovered && method !== 'DELETE') {
    if (await recoverIdentity()) return request<T>(path, { method, body, auth, timeout, recovered: true });
  }
  if (!response.ok) {
    const error = new ApiError((data && data.error) || `http_${response.status}`, data?.message, response.status);
    error.body = data;
    throw error;
  }
  return data as T;
}

type Opts = Omit<RequestOptions, 'method' | 'body'>;
export const api = {
  get: <T = unknown>(path: string, options?: Opts) => request<T>(path, { ...options, method: 'GET' }),
  post: <T = unknown>(path: string, body?: unknown, options?: Opts) => request<T>(path, { ...options, method: 'POST', body }),
  put: <T = unknown>(path: string, body?: unknown, options?: Opts) => request<T>(path, { ...options, method: 'PUT', body }),
  del: <T = unknown>(path: string, options?: Opts) => request<T>(path, { ...options, method: 'DELETE' }),
};

/** Registers the device on first use (optionally with a chosen nickname and a platform hint) and reuses the stored credential after. */
export async function ensureDevice(nickname?: string | null, hint?: string | null): Promise<DeviceCreds> {
  const existing = loadCreds();
  if (existing && existing.deviceId && existing.deviceKey) return existing;
  const body: Record<string, string> = {};
  if (nickname) body.nickname = nickname;
  if (hint) body.platform = hint;
  const created = await request<{ deviceId: string; deviceKey: string; nickname: string }>('/device', { method: 'POST', auth: false, body });
  const creds: DeviceCreds = { deviceId: created.deviceId, deviceKey: created.deviceKey, nickname: created.nickname };
  const lost = identityLost(); // read before saving, which clears it
  saveStoredCreds(creds);
  // A new identity starts empty on the server: the sync baseline restarts from zero, however the registration came about
  // (an earlier try after the server forgot this device may have failed, and a later one is the one that works).
  try {
    identityResetHandler?.(creds, lost);
  } catch {
    /* the handler must not block registering */
  }
  return creds;
}

type ErrorLike = { code?: string; status?: number; message?: string } | null | undefined;

/** Player-facing text for the failures every endpoint can return. `fallback` is the caller's own wording. */
export function apiErrorMessage(error: ErrorLike, fallback = 'Dragons could not do that right now.'): string {
  const code = error && error.code;
  if (code === 'network') return error?.message || 'Dragons need internet for that.';
  if (code === 'rate_limited') return 'Slow down a moment, then try again.';
  if (code === 'server_error' || (error && (error.status ?? 0) >= 500)) return 'The dragon server tripped. Try again in a moment.';
  return fallback;
}

/** A failure that can clear up by itself: no connection, a timeout, a server error or a rate limit. */
export function isTransientError(error: ErrorLike): boolean {
  const code = error && error.code;
  return code === 'network' || code === 'rate_limited' || Boolean(error && (error.status ?? 0) >= 500);
}

export interface RetryOptions {
  delays?: number[];
  sleep?: (ms: number) => Promise<unknown>;
  onRetry?: (attempt: number) => void;
  keepGoing?: () => boolean;
}

/** Runs `task` again after each wait in `delays` while it fails with a transient error. Only for requests safe to repeat. */
export async function withRetry<T>(task: () => Promise<T>, o: RetryOptions = {}): Promise<T> {
  const { delays = [2000, 4000, 8000], sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), onRetry, keepGoing } = o;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (!isTransientError(error as ErrorLike) || attempt >= delays.length) throw error;
      onRetry?.(attempt);
      await sleep(delays[attempt] as number);
      if (keepGoing && !keepGoing()) throw error;
    }
  }
}
