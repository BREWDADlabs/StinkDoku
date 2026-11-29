import { describe, expect, it, vi } from 'vitest';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { setReminder, syncReminder, type ReminderDeps } from './reminder';
import { createGameStore } from './store/store';
import { todayUTC } from '../core/puzzle';

function setup(settings = {}, save = defaultSave(), permission = 'granted', isNative = true) {
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: () => ({ ...defaultSettings(), ...settings }), writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  const at = new Date('2026-11-17T12:00:00Z');
  const deps: ReminderDeps = {
    isNative,
    notify: { scheduleDaily: vi.fn(async () => true), cancelDaily: vi.fn(async () => true), requestPermission: vi.fn(async () => permission) },
    reminderAt: vi.fn(() => at),
    now: () => new Date('2026-11-17T08:00:00Z'),
  };
  return { store, deps, at };
}

describe('daily reminder', () => {
  it('does nothing on the web', async () => {
    const { store, deps } = setup({ dailyReminder: true }, defaultSave(), 'granted', false);
    await syncReminder(store, deps);
    expect(deps.notify.scheduleDaily).not.toHaveBeenCalled();
    expect(deps.notify.cancelDaily).not.toHaveBeenCalled();
  });
  it('cancels when the switch is off', async () => {
    const { store, deps } = setup({ dailyReminder: false });
    await syncReminder(store, deps);
    expect(deps.notify.cancelDaily).toHaveBeenCalledOnce();
  });
  it('schedules at the chosen time, skipping a finished day', async () => {
    const save = defaultSave();
    save.daily[todayUTC()] = { done: true, stars: 2, seconds: 50 } as never;
    const { store, deps, at } = setup({ dailyReminder: true, dailyReminderTime: '09:30' }, save);
    await syncReminder(store, deps);
    expect(deps.reminderAt).toHaveBeenCalledWith(9, 30, todayUTC(), expect.any(Date), todayUTC());
    expect(deps.notify.scheduleDaily).toHaveBeenCalledWith(9, 30, at);
  });
  it('asks for permission only when turning it on; a refusal leaves it off', async () => {
    const denied = setup({}, defaultSave(), 'denied');
    expect(await setReminder(denied.store, true, denied.deps)).toBe(false);
    expect(denied.store.settings.value.dailyReminder).toBe(false);
    expect(denied.deps.notify.scheduleDaily).not.toHaveBeenCalled();
    const ok = setup();
    expect(await setReminder(ok.store, true, ok.deps)).toBe(true);
    expect(ok.store.settings.value.dailyReminder).toBe(true);
    expect(ok.store.settings.value.dailyReminderTime).toBe('17:00');
    expect(ok.deps.notify.scheduleDaily).toHaveBeenCalledOnce();
    await setReminder(ok.store, false, ok.deps);
    expect(ok.deps.notify.requestPermission).toHaveBeenCalledOnce();
    expect(ok.deps.notify.cancelDaily).toHaveBeenCalledOnce();
  });
});
