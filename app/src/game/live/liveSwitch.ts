// The Friends Live switch: a device-local flag set from the tester menu (7 taps on the version line, then the daily code).
// Off (the default) the app has the classic Friends screen, no live socket and no
// invitation pop-ups. On, the live inbox, invitations, presence and the live Friends screen are used. The Worker side is
// harmless for a device that never turns this on. The app reloads when the switch changes.
import { storage } from '../../platform/storage';

export const LIVE_KEY = 'stinky-friends-live';

export const liveOn = (): boolean => storage.get(LIVE_KEY) === '1';

export function setLiveOn(on: boolean): void {
  if (on) storage.set(LIVE_KEY, '1');
  else storage.remove(LIVE_KEY);
}
