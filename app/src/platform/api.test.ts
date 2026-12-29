import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { DeviceCreds } from './save';

// api keeps module state (the storage cache), so each test loads a fresh copy.
async function fresh() {
  vi.resetModules();
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: unknown) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
  });
  const { storage } = await import('./storage');
  await storage.init();
  const api = await import('./api');
  return { api, store };
}

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const OLD: DeviceCreds = { deviceId: 'old-id', deviceKey: 'old-key', nickname: 'Old Dragon 01' };
const NEW: DeviceCreds = { deviceId: 'new-id', deviceKey: 'new-key', nickname: 'New Dragon 02' };

beforeEach(() => vi.stubGlobal('location', { origin: 'https://play.stinkdoku.com' }));
afterEach(() => vi.unstubAllGlobals());

describe('a device the server no longer knows', () => {
  it('gets a new identity and the request is sent again with it', async () => {
    const { api } = await fresh();
    api.saveCreds(OLD);
    const calls: { url: string; method?: string; auth?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
      calls.push({ url, method: init.method, auth: init.headers.Authorization });
      if (url.endsWith('/device') && init.method === 'POST') return reply(200, NEW);
      return init.headers.Authorization === 'Device new-id.new-key' ? reply(200, { ok: 1 }) : reply(401, { error: 'bad_auth' });
    }));
    const reset = vi.fn();
    api.onIdentityReset(reset);
    await expect(api.api.put('/progress', { progress: {} })).resolves.toEqual({ ok: 1 });
    expect(calls.map((c) => `${c.method} ${c.url.replace(/^.*\/api\/v1/, '')}`)).toEqual(['PUT /progress', 'POST /device', 'PUT /progress']);
    expect(api.loadCreds()).toEqual(NEW);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenLastCalledWith(NEW, true);
  });

  it('registers once when several requests fail together', async () => {
    const { api } = await fresh();
    api.saveCreds(OLD);
    let registrations = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
      if (url.endsWith('/device') && init.method === 'POST') { registrations += 1; return reply(200, NEW); }
      return init.headers.Authorization === 'Device new-id.new-key' ? reply(200, {}) : reply(401, { error: 'bad_auth' });
    }));
    await Promise.all([api.api.get('/friends'), api.api.get('/progress'), api.api.get('/device')]);
    expect(registrations).toBe(1);
  });

  it('never recovers for DELETE, and gives up after one try', async () => {
    const { api } = await fresh();
    api.saveCreds(OLD);
    const fetchMock = vi.fn(async (url: string, init: RequestInit & { headers: Record<string, string> }) => (url.endsWith('/device') && init.method === 'POST' ? reply(200, NEW) : reply(401, { error: 'bad_auth' })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.api.del('/device')).rejects.toMatchObject({ code: 'bad_auth' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(api.loadCreds()).toEqual(OLD);
    // The new identity is refused too (should not happen): the error is returned, not retried forever.
    await expect(api.api.get('/friends')).rejects.toMatchObject({ code: 'bad_auth' });
    expect(fetchMock).toHaveBeenCalledTimes(4); // 1 + GET, POST /device, GET again
  });

  it('keeps the error when a new identity cannot be registered', async () => {
    const { api } = await fresh();
    api.saveCreds(OLD);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit & { headers: Record<string, string> }) => (url.endsWith('/device') && init.method === 'POST' ? reply(429, { error: 'rate_limited' }) : reply(401, { error: 'bad_auth' }))));
    await expect(api.api.get('/friends')).rejects.toMatchObject({ code: 'bad_auth' });
  });
});

describe('apiErrorMessage', () => {
  it('has plain text for the failures every endpoint can return', async () => {
    const { api } = await fresh();
    expect(api.apiErrorMessage({ code: 'server_error', status: 500 })).toMatch(/Try again in a moment/);
    expect(api.apiErrorMessage({ code: 'http_502', status: 502 })).toMatch(/Try again in a moment/);
    expect(api.apiErrorMessage({ code: 'rate_limited', status: 429 })).toMatch(/Slow down/);
    expect(api.apiErrorMessage({ code: 'network', message: 'No internet' })).toBe('No internet');
    expect(api.apiErrorMessage({ code: 'bad_code', status: 400 }, 'Mine')).toBe('Mine');
  });
});

describe('withRetry', () => {
  const sleep = (): Promise<void> => Promise.resolve();
  it('tries again after a transient failure and returns the result', async () => {
    const { api } = await fresh();
    const task = vi.fn().mockRejectedValueOnce({ code: 'network' }).mockRejectedValueOnce({ code: 'server_error', status: 500 }).mockResolvedValue('saved');
    const onRetry = vi.fn();
    await expect(api.withRetry(task, { sleep, onRetry })).resolves.toBe('saved');
    expect(task).toHaveBeenCalledTimes(3);
    expect(onRetry.mock.calls.map((c) => c[0])).toEqual([0, 1]);
  });
  it('does not repeat a request the server refused', async () => {
    const { api } = await fresh();
    const task = vi.fn().mockRejectedValue({ code: 'wrong_solution', status: 400 });
    await expect(api.withRetry(task, { sleep })).rejects.toMatchObject({ code: 'wrong_solution' });
    expect(task).toHaveBeenCalledTimes(1);
  });
  it('gives up after the last wait, and stops early when the player moved on', async () => {
    const { api } = await fresh();
    const task = vi.fn().mockRejectedValue({ code: 'network' });
    await expect(api.withRetry(task, { sleep, delays: [1, 1] })).rejects.toMatchObject({ code: 'network' });
    expect(task).toHaveBeenCalledTimes(3);
    task.mockClear();
    await expect(api.withRetry(task, { sleep, keepGoing: () => false })).rejects.toMatchObject({ code: 'network' });
    expect(task).toHaveBeenCalledTimes(1);
  });
});

describe('registering again after a failure', () => {
  it('when registering again failed at first, the reset still happens at the later registration (the sync baseline restarts from zero)', async () => {
    const { api } = await fresh();
    api.saveCreds(OLD);
    let up = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
      if (url.endsWith('/device') && init.method === 'POST') return up ? reply(200, NEW) : Promise.reject(new TypeError('network down'));
      return reply(401, { error: 'bad_auth' });
    }));
    const reset = vi.fn();
    api.onIdentityReset(reset);
    await expect(api.api.get('/progress')).rejects.toBeDefined(); // the server forgot us; registering failed
    expect(reset).not.toHaveBeenCalled();
    up = true;
    await api.ensureDevice(null, 'web'); // later: the player picks a name, or opens the Daily Race
    expect(reset).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenLastCalledWith(NEW, true);
  });
});

describe('a player who goes online for the first time', () => {
  const online = () => vi.stubGlobal('fetch', vi.fn(async () => reply(200, NEW)));
  it('is not reported as a lost identity (nothing was linked, so nothing is "no longer linked")', async () => {
    const { api } = await fresh();
    online();
    const reset = vi.fn();
    api.onIdentityReset(reset);
    await api.ensureDevice(null, 'web');
    expect(reset).toHaveBeenCalledExactlyOnceWith(NEW, false);
  });
  it('nor is one who deleted their data, even when the server had forgotten the device before that', async () => {
    const { api } = await fresh();
    const { clearCreds } = await import('./save');
    api.saveCreds(OLD);
    clearCreds('bad_auth');
    clearCreds('delete-data');
    online();
    const reset = vi.fn();
    api.onIdentityReset(reset);
    await api.ensureDevice(null, 'web');
    expect(reset).toHaveBeenCalledExactlyOnceWith(NEW, false);
  });
  it('a lost identity is told once, not again at a later registration', async () => {
    const { api } = await fresh();
    const { clearCreds, identityLost } = await import('./save');
    api.saveCreds(OLD);
    clearCreds('bad_auth');
    expect(identityLost()).toBe(true);
    online();
    await api.ensureDevice(null, 'web');
    expect(identityLost()).toBe(false);
  });
});

describe('a reply whose body stalls after its headers arrive', () => {
  it('is given up on by the same timeout as any dead request, so nothing waits for ever', async () => {
    vi.useFakeTimers();
    const { api } = await fresh();
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"rank":'));
          init.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    let settled = 'pending';
    api.request('/daily/submit', { method: 'POST', body: {}, auth: false }).then(() => (settled = 'resolved'), (e: { code?: string }) => (settled = `rejected ${e.code}`));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe('rejected network');
    vi.useRealTimers();
  });
});
