// The daily reminder (native apps only). A local notification: off by default, at most one nudge a day,
// never on a day whose daily is finished. "Today" is the puzzle's UTC day, like the daily race. On the web nothing happens.
import { effect } from '@preact/signals';
import { dailyDoneDate, reminderParts } from '../core/daily';
import { todayUTC } from '../core/puzzle';
import * as nativeModule from '../platform/native';
import type { GameStore } from './store/types';

export interface ReminderDeps {
  isNative: boolean;
  notify: Pick<typeof nativeModule.notify, 'scheduleDaily' | 'cancelDaily' | 'requestPermission'>;
  reminderAt: typeof nativeModule.dailyReminderAt;
  now: () => Date;
}

const realReminderDeps: ReminderDeps = {
  isNative: nativeModule.isNative,
  notify: nativeModule.notify,
  reminderAt: nativeModule.dailyReminderAt,
  now: () => new Date(),
};

/** Makes the scheduled notifications match the settings and today's progress. */
export async function syncReminder(store: GameStore, deps: ReminderDeps = realReminderDeps): Promise<void> {
  if (!deps.isNative) return;
  const { dailyReminder, dailyReminderTime } = store.settings.value;
  if (!dailyReminder) {
    await deps.notify.cancelDaily();
    return;
  }
  const [h, m] = reminderParts(dailyReminderTime);
  const today = todayUTC();
  await deps.notify.scheduleDaily(h, m, deps.reminderAt(h, m, dailyDoneDate(store.save.value, today), deps.now(), today));
}

/** Turning the reminder on is the only time the app asks for notification permission. Returns whether it is now on. */
export async function setReminder(store: GameStore, on: boolean, deps: ReminderDeps = realReminderDeps): Promise<boolean> {
  if (on && (await deps.notify.requestPermission()) !== 'granted') {
    store.updateSettings({ dailyReminder: false });
    return false;
  }
  store.updateSettings(on ? { dailyReminder: true, dailyReminderTime: store.settings.value.dailyReminderTime || '17:00' } : { dailyReminder: false });
  await syncReminder(store, deps);
  return on;
}

/** Re-syncs when the switch, the time, or today's finished state changes. Returns the stop function. */
export function watchReminder(store: GameStore, deps: ReminderDeps = realReminderDeps): () => void {
  if (!deps.isNative) return () => undefined;
  return effect(() => {
    const s = store.settings.value;
    void [s.dailyReminder, s.dailyReminderTime, dailyDoneDate(store.save.value, todayUTC())];
    void syncReminder(store, deps);
  });
}
