import { afterEach, describe, expect, it, vi } from 'vitest';
import { pushBack } from '../brand/ui/back';
import { createNav } from './nav';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

describe('screen stack', () => {
  it('starts on home; push and pop move through screens', () => {
    const nav = createNav({ minimize: vi.fn() });
    expect(nav.current.value).toBe('home');
    nav.push('levels');
    nav.push('play');
    expect(nav.stack.value).toEqual(['home', 'levels', 'play']);
    expect(nav.pop()).toBe(true);
    expect(nav.current.value).toBe('levels');
  });

  it('does not push the screen already on top; replace and reset change the stack', () => {
    const nav = createNav({ minimize: vi.fn() });
    nav.push('settings');
    nav.push('settings');
    expect(nav.stack.value).toEqual(['home', 'settings']);
    nav.replace('stats');
    expect(nav.stack.value).toEqual(['home', 'stats']);
    nav.reset('play');
    expect(nav.stack.value).toEqual(['play']);
  });

  it('pop never removes the root', () => {
    const nav = createNav({ minimize: vi.fn() });
    expect(nav.pop()).toBe(false);
    expect(nav.stack.value).toEqual(['home']);
  });
});

describe('the back button', () => {
  it('closes an open sheet first, before anything else', () => {
    const nav = createNav({ minimize: vi.fn() });
    nav.push('settings');
    const closed = vi.fn();
    cleanups.push(pushBack(closed));
    expect(nav.back()).toBe(true);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(nav.current.value).toBe('settings');
  });

  it('then asks the leave guard; a guard that returns false keeps the player on the screen', () => {
    const nav = createNav({ minimize: vi.fn() });
    nav.push('h2h');
    const guard = vi.fn(() => false);
    nav.setGuard(guard);
    expect(nav.back()).toBe(true);
    expect(guard).toHaveBeenCalledTimes(1);
    expect(nav.current.value).toBe('h2h');
    nav.setGuard(() => true);
    expect(nav.back()).toBe(true);
    expect(nav.current.value).toBe('home');
  });

  it('then goes back one screen', () => {
    const nav = createNav({ minimize: vi.fn() });
    nav.push('levels');
    nav.push('play');
    nav.back();
    expect(nav.current.value).toBe('levels');
  });

  it('at the root it minimizes the app and reports it left', () => {
    const minimize = vi.fn();
    const nav = createNav({ minimize });
    expect(nav.back()).toBe(false);
    expect(minimize).toHaveBeenCalledTimes(1);
  });
});

describe('a one-screen stack that is not Home: Back goes Home, and only Home minimizes', () => {
  it('a lone Daily screen (what Back to daily used to leave) goes Home', () => {
    const minimize = vi.fn();
    const nav = createNav({ minimize });
    nav.reset('daily');
    expect(nav.back()).toBe(true);
    expect(nav.stack.value).toEqual(['home']);
    expect(minimize).not.toHaveBeenCalled();
  });

  it('a resumed board (boot, or a parked race put back) goes Home, not out of the app', () => {
    const minimize = vi.fn();
    const nav = createNav({ minimize });
    nav.reset('play');
    expect(nav.back()).toBe(true);
    expect(nav.stack.value).toEqual(['home']);
    expect(minimize).not.toHaveBeenCalled();
  });

  it('an old saved stack of Daily then the board walks back to Home in two steps', () => {
    const minimize = vi.fn();
    const nav = createNav({ minimize });
    nav.reset('daily');
    nav.push('play');
    nav.back();
    expect(nav.stack.value).toEqual(['daily']);
    nav.back();
    expect(nav.stack.value).toEqual(['home']);
    expect(minimize).not.toHaveBeenCalled();
    expect(nav.back()).toBe(false); // now at Home
    expect(minimize).toHaveBeenCalledTimes(1);
  });

  it('a sheet and a leave guard still come before it', () => {
    const nav = createNav({ minimize: vi.fn() });
    nav.reset('daily');
    const closed = vi.fn();
    cleanups.push(pushBack(closed));
    nav.back();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(nav.stack.value).toEqual(['daily']);
    nav.setGuard(() => false);
    nav.back();
    expect(nav.stack.value).toEqual(['daily']);
  });
});

