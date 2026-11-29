// Optional daily reminder: a local notification at a time the player picks (native apps only).
import { nativeListener, plugin } from './nativeBridge';

const DAILY_NOTIFICATION_ID = 1;
/** How many days ahead the reminder is scheduled (ids 1..N): the plugin cannot repeat a notification that has a date. */
export const DAILY_REMINDER_DAYS = 7;
const dailyReminderIds = (): number[] => Array.from({ length: DAILY_REMINDER_DAYS }, (_, day) => DAILY_NOTIFICATION_ID + day);

/** The UTC day ('YYYY-MM-DD') for an instant: the same day the daily puzzle uses. */
export function utcDay(date: Date | string | number = new Date()): string {
  return new Date(date).toISOString().slice(0, 10);
}

/** The next Date at hour:minute in LOCAL time: today if still ahead, otherwise tomorrow. skipToday forces tomorrow. */
export function nextDailyAt(hour: number, minute: number, now: Date = new Date(), skipToday = false): Date {
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  if (skipToday || at.getTime() <= new Date(now).getTime()) at.setDate(at.getDate() + 1);
  return at;
}

/** First fire time: skips today only when `doneUtc` (the UTC day already finished) equals the current UTC day. */
export function dailyReminderAt(
  hour: number,
  minute: number,
  doneUtc: string | null = null,
  now: Date = new Date(),
  todayUtc: string = utcDay(now),
): Date {
  return nextDailyAt(hour, minute, now, Boolean(doneUtc) && doneUtc === todayUtc);
}

interface NotifyPlugin {
  checkPermissions(): Promise<{ display?: string }>;
  requestPermissions(): Promise<{ display?: string }>;
  cancel(o: unknown): Promise<unknown>;
  schedule(o: unknown): Promise<unknown>;
}

export const notify = {
  /** 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale' | 'unavailable' */
  async requestPermission(): Promise<string> {
    const LN = plugin<NotifyPlugin>('LocalNotifications');
    if (!LN) return 'unavailable';
    try {
      const current = await LN.checkPermissions();
      if (current && current.display === 'granted') return 'granted';
      const next = await LN.requestPermissions();
      return (next && next.display) || 'denied';
    } catch {
      return 'denied';
    }
  },

  /** One nudge a day at the chosen local time, as separate one-time notifications for the next days. Returns true when scheduled. */
  async scheduleDaily(hour = 17, minute = 0, at?: Date): Promise<boolean> {
    const LN = plugin<NotifyPlugin>('LocalNotifications');
    if (!LN) return false;
    try {
      const first = at instanceof Date ? at : nextDailyAt(hour, minute);
      await LN.cancel({ notifications: dailyReminderIds().map((id) => ({ id })) });
      await LN.schedule({
        notifications: dailyReminderIds().map((id, day) => {
          const when = new Date(first);
          when.setDate(when.getDate() + day); // local days, so the hour holds across a clock change
          return {
            id,
            title: 'StinkDoku 🐉',
            body: "Today's Daily Race is ready!",
            smallIcon: 'ic_stat_dragon',
            // An exact alarm would bounce the player to the system "Alarms & reminders" screen on Android 12+.
            isExactNotification: false,
            schedule: { at: when, allowWhileIdle: true },
          };
        }),
      });
      return true;
    } catch {
      return false;
    }
  },

  async cancelDaily(): Promise<boolean> {
    const LN = plugin<NotifyPlugin>('LocalNotifications');
    if (!LN) return false;
    try {
      await LN.cancel({ notifications: dailyReminderIds().map((id) => ({ id })) });
      return true;
    } catch {
      return false;
    }
  },

  /** Fired when the player taps the reminder (native only). Returns an unsubscribe function. */
  onAction(fn: (...args: unknown[]) => unknown): () => void {
    return nativeListener('LocalNotifications', 'localNotificationActionPerformed', fn) ?? (() => undefined);
  },
};
