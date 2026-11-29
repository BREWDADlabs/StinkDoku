import { afterEach, describe, expect, it } from 'vitest';
import { MAX_ERRORS, clearErrors, installGlobalErrorHandlers, lastErrors, recordError } from './errors';

afterEach(clearErrors);

describe('in-memory error log', () => {
  it('keeps the message, stack, source and time of each error', () => {
    recordError(new Error('boom'), 'screen', 123);
    const [e] = lastErrors();
    expect(e).toMatchObject({ time: 123, source: 'screen', message: 'boom' });
    expect(e?.stack).toContain('boom');
  });

  it('accepts strings and other values', () => {
    recordError('plain text');
    recordError({ code: 7 });
    expect(lastErrors().map((e) => e.message)).toEqual(['plain text', '{"code":7}']);
  });

  it('records a value that cannot be turned into JSON instead of throwing from the error handler', () => {
    const loop: { self?: unknown } = {};
    loop.self = loop;
    expect(() => recordError(loop)).not.toThrow();
    expect(() => recordError(BigInt(10))).not.toThrow();
    expect(lastErrors().map((e) => e.message)).toEqual(['[object Object]', '10']);
  });

  it('keeps only the last 50', () => {
    for (let i = 0; i < MAX_ERRORS + 10; i++) recordError(`e${i}`);
    expect(lastErrors()).toHaveLength(50);
    expect(lastErrors()[0]?.message).toBe('e10');
    expect(lastErrors().at(-1)?.message).toBe(`e${MAX_ERRORS + 9}`);
  });

  it('returns a copy, so callers cannot change the log', () => {
    recordError('x');
    (lastErrors() as unknown[]).length = 0;
    expect(lastErrors()).toHaveLength(1);
  });

  it('records window errors and unhandled rejections, and stops when removed', () => {
    const target = new EventTarget() as unknown as Window;
    const off = installGlobalErrorHandlers(target);
    const err = new Event('error') as ErrorEvent;
    Object.assign(err, { error: new Error('uncaught') });
    target.dispatchEvent(err);
    const rejection = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.assign(rejection, { reason: new Error('rejected') });
    target.dispatchEvent(rejection);
    expect(lastErrors().map((e) => [e.source, e.message])).toEqual([['window', 'uncaught'], ['promise', 'rejected']]);
    off();
    target.dispatchEvent(err);
    expect(lastErrors()).toHaveLength(2);
  });

  it('nothing is sent anywhere: the module has no network code', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('app/src/game/errors.ts', 'utf8');
    expect(src).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/);
  });
});
