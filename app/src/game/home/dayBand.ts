// Day and night on Home. The phone's own clock decides, by the local hour only: no location is asked
// for and nothing is sent anywhere. The bands are
//   morning 06:00 to 10:59, day 11:00 to 17:59, evening 18:00 to 20:59, night 21:00 to 05:59.
// A band changes only how the Home picture looks (a tint in CSS) and whether the longear dragon is asleep (at night).
// The player's Light / Dark / System setting still decides the page colors.
import { useEffect, useState } from 'preact/hooks';
import type { Band } from './clipPlayer';

/** The first hour of each band, in order through the day (06, 11, 18, 21; before 06 it is still night). */
const BAND_STARTS: readonly { band: Band; from: number }[] = [
  { band: 'morning', from: 6 },
  { band: 'day', from: 11 },
  { band: 'evening', from: 18 },
  { band: 'night', from: 21 },
];

/** The band for a local hour (0 to 23). */
export function bandOfHour(hour: number): Band {
  let band: Band = 'night'; // 00:00 to 05:59 belongs to the night that began at 21:00
  for (const s of BAND_STARTS) if (hour >= s.from) band = s.band;
  return band;
}

/** The band for a moment, by the local clock of the phone. */
export const bandAt = (when: Date): Band => bandOfHour(when.getHours());

/** How often Home looks at the clock again while it is open. */
export const BAND_RECHECK_MS = 60_000;

/** The band now, looked at again each minute while the component is on screen. `now` is the clock (milliseconds), faked in tests. */
export function useDayBand(now: () => number = Date.now): Band {
  const [band, setBand] = useState<Band>(() => bandAt(new Date(now())));
  useEffect(() => {
    const look = (): void => setBand(bandAt(new Date(now())));
    look();
    const id = setInterval(look, BAND_RECHECK_MS);
    return () => clearInterval(id);
  }, [now]);
  return band;
}
