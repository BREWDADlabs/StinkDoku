import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyUpdate, registerServiceWorker, updateReady, type SwContainer } from './swRegister';

class FakeWorker {
  state = 'installing';
  posted: unknown[] = [];
  listeners: (() => void)[] = [];
  addEventListener(_t: string, fn: () => void) {
    this.listeners.push(fn);
  }
  postMessage(m: unknown) {
    this.posted.push(m);
  }
  install() {
    this.state = 'installed';
    this.listeners.forEach((f) => f());
  }
}

function container(controlled: boolean, waiting: FakeWorker | null = null) {
  const reg = { waiting: waiting as unknown as ServiceWorker | null, installing: null as unknown as ServiceWorker | null, found: [] as (() => void)[], addEventListener(_t: 'updatefound', fn: () => void) { this.found.push(fn); } };
  const changes: (() => void)[] = [];
  const c = {
    controller: controlled ? ({} as ServiceWorker) : null,
    register: vi.fn(async () => reg),
    addEventListener: (_t: 'controllerchange', fn: () => void) => changes.push(fn),
  };
  return { c: c as unknown as SwContainer, reg, changes };
}
afterEach(() => {
  updateReady.value = false;
});

describe('service worker registration', () => {
  it('registers ./sw.js; a failure or no support is fine', async () => {
    const { c } = container(false);
    expect(await registerServiceWorker(c)).toBe(true);
    expect(c.register).toHaveBeenCalledWith('./sw.js');
    expect(await registerServiceWorker(undefined)).toBe(false);
    const broken = { ...c, register: vi.fn(async () => Promise.reject(new Error('no'))) } as unknown as SwContainer;
    expect(await registerServiceWorker(broken)).toBe(false);
  });
  it('the first install is not an update', async () => {
    const { c, reg } = container(false);
    await registerServiceWorker(c);
    const w = new FakeWorker();
    reg.installing = w as unknown as ServiceWorker;
    reg.found.forEach((f) => f());
    w.install();
    expect(updateReady.value).toBe(false);
  });
  it('a worker that installs while another controls the page is an update, ready to apply', async () => {
    const { c, reg, changes } = container(true);
    await registerServiceWorker(c);
    const w = new FakeWorker();
    reg.installing = w as unknown as ServiceWorker;
    reg.found.forEach((f) => f());
    expect(updateReady.value).toBe(false);
    w.install();
    expect(updateReady.value).toBe(true);
    const reload = vi.fn();
    applyUpdate(c, reload);
    expect(w.posted).toEqual(['skip-waiting']);
    expect(reload).not.toHaveBeenCalled();
    changes.forEach((f) => f());
    changes.forEach((f) => f());
    expect(reload).toHaveBeenCalledOnce();
  });
  it('an update that was still installing when the page started watching is noticed too', async () => {
    const { c, reg } = container(true);
    const w = new FakeWorker();
    reg.installing = w as unknown as ServiceWorker;
    await registerServiceWorker(c);
    expect(updateReady.value).toBe(false);
    w.install();
    expect(updateReady.value).toBe(true);
  });
  it('an update that was already waiting when the page opened is noticed', async () => {
    const { c } = container(true, new FakeWorker());
    await registerServiceWorker(c);
    expect(updateReady.value).toBe(true);
  });
});
