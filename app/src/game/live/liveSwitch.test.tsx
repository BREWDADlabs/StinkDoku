import { afterEach, describe, expect, it } from 'vitest';
import { storage } from '../../platform/storage';
import { SCREENS } from '../screens';
import { LIVE_KEY, liveOn, setLiveOn } from './liveSwitch';

afterEach(() => storage.remove(LIVE_KEY));

describe('the Friends Live switch', () => {
  it('is off by default, on after setLiveOn(true), and off again after setLiveOn(false)', () => {
    expect(liveOn()).toBe(false);
    setLiveOn(true);
    expect(liveOn()).toBe(true);
    expect(storage.get(LIVE_KEY)).toBe('1');
    setLiveOn(false);
    expect(liveOn()).toBe(false);
    expect(storage.get(LIVE_KEY)).toBeFalsy();
  });

  it('only the exact value 1 counts as on', () => {
    storage.set(LIVE_KEY, 'true');
    expect(liveOn()).toBe(false);
    storage.set(LIVE_KEY, '1');
    expect(liveOn()).toBe(true);
  });

  it('the Friends route shows the classic screen while off and the live one while on', () => {
    const name = (): string => ((SCREENS.friends() as unknown as { type: { name: string } }).type.name);
    expect(name()).toBe('FriendsClassicScreen');
    setLiveOn(true);
    expect(name()).toBe('FriendsScreen');
  });
});
