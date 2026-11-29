// Small fetch wrapper for the StinkDoku API + random device credentials.
//
// `ensureDevice()` registers the device lazily on first use and caches the
// credential under `stinky-dragons-device-v1` through the storage adapter (task
// 3.4), so it survives WebView storage eviction on native. Errors are thrown as
// `ApiError { code }`.

import { API_BASE, PRIMARY_API_BASE, FALLBACK_API_BASE } from './config.js';
import { storage } from './storage.js';
import { platform } from './native.js';

const DEVICE_KEY = 'stinky-dragons-device-v1';
const TIMEOUT_MS = 8000;

export class ApiError extends Error {
  constructor(code, message, status) {
    super(message || code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status || 0;
  }
}

export function loadCreds() {
  const raw = storage.get(DEVICE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function saveCreds(creds) {
  storage.set(DEVICE_KEY, JSON.stringify(creds));
}

export function clearCreds() {
  storage.remove(DEVICE_KEY);
}

// Called after this device was given a new online identity because the server no longer
// knew the old one (see `recoverIdentity`). The game uses it to re-send its whole progress.
let identityResetHandler = null;
export function onIdentityReset(handler) {
  identityResetHandler = typeof handler === 'function' ? handler : null;
}

// The server answers 401 `bad_auth` when it does not know this device any more: the
// player unlinked it from another device, or deleted their data there. The saved
// credential can never work again, so every online feature stayed broken until the app
// was reinstalled. Drop it and register a fresh identity (local progress is kept and
// synced to it). Concurrent callers share one registration. Resolves to the new
// credential, or null when registering failed (offline, rate limited).
let recovering = null;
export function recoverIdentity() {
  if (!recovering) {
    recovering = (async () => {
      clearCreds();
      try {
        const creds = await ensureDevice(null, platform);
        if (identityResetHandler) {
          try { identityResetHandler(creds); } catch { /* the handler must not block recovery */ }
        }
        return creds;
      } catch {
        return null;
      }
    })().finally(() => { recovering = null; });
  }
  return recovering;
}

export async function request(path, { method = 'GET', body, auth = true, timeout = TIMEOUT_MS, recovered = false } = {}) {
  const headers = {};
  let sentCreds = false;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const creds = loadCreds();
    if (creds && creds.deviceId) {
      headers.Authorization = `Device ${creds.deviceId}.${creds.deviceKey}`;
      sentCreds = true;
    }
  }

  // Failover: only idempotent GETs may transparently retry against
  // the fallback origin. Writes — especially the destructive DELETE — must never
  // be replayed against a second host, and a debug override is never failed over.
  const bases = [API_BASE];
  if (method === 'GET' && API_BASE === PRIMARY_API_BASE) bases.push(FALLBACK_API_BASE);

  let response = null;
  for (const base of bases) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      response = await fetch(base + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      response = null;
    } finally {
      clearTimeout(timer);
    }
    if (response) break;
  }
  if (!response) throw new ApiError('network', 'Dragons need internet to race — practice instead!', 0);

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  // One recovery per request, and never for DELETE: "Delete my data" on an identity that
  // is already gone must not create a new one just to delete it.
  if (response.status === 401 && data && data.error === 'bad_auth' && sentCreds && !recovered && method !== 'DELETE') {
    if (await recoverIdentity()) return request(path, { method, body, auth, timeout, recovered: true });
  }
  if (!response.ok) {
    const error = new ApiError((data && data.error) || `http_${response.status}`, data && data.message, response.status);
    error.body = data;
    throw error;
  }
  return data;
}

export const api = {
  get: (path, options) => request(path, { ...options, method: 'GET' }),
  post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
  put: (path, body, options) => request(path, { ...options, method: 'PUT', body }),
  del: (path, options) => request(path, { ...options, method: 'DELETE' }),
};

// Registers the device on first use (optionally with a chosen nickname and a platform
// hint used by the device list) and reuses the stored credential afterwards.
export async function ensureDevice(nickname, platform) {
  const existing = loadCreds();
  if (existing && existing.deviceId && existing.deviceKey) return existing;
  const body = {};
  if (nickname) body.nickname = nickname;
  if (platform) body.platform = platform;
  const created = await request('/device', {
    method: 'POST',
    auth: false,
    body,
  });
  const creds = { deviceId: created.deviceId, deviceKey: created.deviceKey, nickname: created.nickname };
  saveCreds(creds);
  return creds;
}

export function deviceNickname() {
  const creds = loadCreds();
  return creds ? creds.nickname : null;
}

// Player-facing text for the failures every endpoint can return. `fallback` is the
// caller's own wording for anything more specific.
export function apiErrorMessage(error, fallback = 'Dragons could not do that right now.') {
  const code = error && error.code;
  if (code === 'network') return error.message || 'Dragons need internet for that.';
  if (code === 'rate_limited') return 'Slow down a moment, then try again.';
  if (code === 'server_error' || (error && error.status >= 500)) return 'The dragon server tripped. Try again in a moment.';
  return fallback;
}

// A failure that can clear up by itself: no connection, a timeout, a server error or a
// rate limit. Anything else (a wrong code, a refused value) will fail the same way again.
export function isTransientError(error) {
  const code = error && error.code;
  return code === 'network' || code === 'rate_limited' || Boolean(error && error.status >= 500);
}

// Runs `task` again after each wait in `delays` while it fails with a transient error.
// Only for requests that are safe to repeat. `onRetry(attempt)` runs before each wait;
// `keepGoing()` returning false stops early (the player moved on).
export async function withRetry(task, { delays = [2000, 4000, 8000], sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onRetry, keepGoing } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (!isTransientError(error) || attempt >= delays.length) throw error;
      if (onRetry) onRetry(attempt);
      await sleep(delays[attempt]);
      if (keepGoing && !keepGoing()) throw error;
    }
  }
}
