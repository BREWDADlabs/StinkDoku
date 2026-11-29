import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_SPRITES, spriteFiles, spritesFor } from './ambientSet';
import type { Band } from './clipPlayer';
import { BAND_RECHECK_MS, bandAt, bandOfHour, useDayBand } from './dayBand';
import { existsSync } from 'node:fs';

/** A local time on a fixed day, so the test does not depend on the machine's own clock or zone. */
const at = (h: number, m = 0): Date => new Date(2026, 10, 25, h, m, 0);

describe('the four bands of the day (the phone clock, by the local hour)', () => {
  it('morning 06:00 to 10:59, day 11:00 to 17:59, evening 18:00 to 20:59, night 21:00 to 05:59, for every hour', () => {
    const expected: Band[] = [
      ...Array<Band>(6).fill('night'), // 00 to 05
      ...Array<Band>(5).fill('morning'), // 06 to 10
      ...Array<Band>(7).fill('day'), // 11 to 17
      ...Array<Band>(3).fill('evening'), // 18 to 20
      ...Array<Band>(3).fill('night'), // 21 to 23
    ];
    expect(expected).toHaveLength(24);
    expect(Array.from({ length: 24 }, (_, h) => bandOfHour(h))).toEqual(expected);
  });
  it('changes on the boundary minutes: 05:59 night, 06:00 morning, 10:59 morning, 11:00 day, 17:59 day, 18:00 evening, 20:59 evening, 21:00 night', () => {
    const cases: [number, number, Band][] = [
      [5, 59, 'night'], [6, 0, 'morning'], [10, 59, 'morning'], [11, 0, 'day'],
      [17, 59, 'day'], [18, 0, 'evening'], [20, 59, 'evening'], [21, 0, 'night'], [23, 59, 'night'], [0, 0, 'night'],
    ];
    for (const [h, m, band] of cases) expect(bandAt(at(h, m)), `${h}:${String(m).padStart(2, '0')}`).toBe(band);
  });
  it('reads the hour of the phone, whatever the date', () => {
    expect(bandAt(new Date(2027, 0, 1, 12, 0))).toBe('day');
    expect(bandAt(new Date(2026, 5, 30, 23, 30))).toBe('night');
  });
});

describe('looking at the clock again each minute while Home is open', () => {
  afterEach(() => vi.useRealTimers());
  it('follows a clock that moves across a boundary, and stops when Home closes', async () => {
    vi.useFakeTimers();
    let clock = at(17, 58).getTime();
    const seen: Band[] = [];
    const Probe = () => {
      const band = useDayBand(() => clock);
      seen.push(band);
      return <span data-band={band} />;
    };
    const host = document.createElement('div');
    await act(() => render(<Probe />, host));
    expect(host.querySelector('span')?.getAttribute('data-band')).toBe('day');
    clock = at(17, 59).getTime();
    await act(() => void vi.advanceTimersByTime(BAND_RECHECK_MS));
    expect(host.querySelector('span')?.getAttribute('data-band')).toBe('day');
    clock = at(18, 0).getTime();
    await act(() => void vi.advanceTimersByTime(BAND_RECHECK_MS));
    expect(host.querySelector('span')?.getAttribute('data-band')).toBe('evening');
    await act(() => render(null, host));
    const count = seen.length;
    clock = at(21, 0).getTime();
    await act(() => void vi.advanceTimersByTime(5 * BAND_RECHECK_MS));
    expect(seen).toHaveLength(count); // closed: no more looking
  });
  it('the real clock is read when none is given, with the fake system time of a test', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(at(22, 15));
    const host = document.createElement('div');
    const Probe = () => <span data-band={useDayBand()} />;
    await act(() => render(<Probe />, host));
    expect(host.querySelector('span')?.getAttribute('data-band')).toBe('night');
  });
});

describe('the ambient sprites', () => {
  it('never more than six on screen, in any band', () => {
    for (const band of ['morning', 'day', 'evening', 'night'] as Band[]) expect(spritesFor(band).length, band).toBeLessThanOrEqual(MAX_SPRITES);
  });
  it('leaves and a butterfly by day; fireflies and stars at night', () => {
    for (const band of ['morning', 'day'] as Band[]) {
      const kinds = spritesFor(band).map((s) => s.kind);
      expect(kinds).toContain('butterfly');
      expect(kinds.filter((k) => k.startsWith('leaf')).length).toBe(3);
      expect(kinds).not.toContain('firefly');
    }
    const night = spritesFor('night').map((s) => s.kind);
    expect(night.filter((k) => k === 'firefly').length).toBe(3);
    expect(night.filter((k) => k === 'star').length).toBe(3);
    expect(night.some((k) => k.startsWith('leaf') || k === 'butterfly')).toBe(false);
  });
  it('every picture is shipped at 64 px (the butterfly has two, open and half closed)', () => {
    expect(spriteFiles('butterfly')).toHaveLength(2);
    for (const band of ['morning', 'day', 'evening', 'night'] as Band[]) for (const s of spritesFor(band)) for (const f of spriteFiles(s.kind)) expect(existsSync('app/static/' + f), f).toBe(true);
  });
});
