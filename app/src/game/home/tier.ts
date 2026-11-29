// How much the Home picture may do on this device. Memory is what closes the app on old iPads and phones, so it decides:
//   still     Reduce motion, or under 3 GB: the picture only, no clip sheet is ever fetched.
//   baseline  3 GB, or memory unknown (a browser that does not say): the small Home clips.
//   rich      4 GB or more: room for the larger Home set when it ships; until then it plays the baseline clips.
import { call, navigatorLike, plugin } from '../../platform/nativeBridge';
import { motionReduced } from './motion';

export type HeroTier = 'still' | 'baseline' | 'rich';

const GB = 1024 ** 3;

/** The tier for a device with `gb` of memory (null when unknown). */
export function tierFor(gb: number | null, reduced: boolean): HeroTier {
  if (reduced) return 'still';
  if (gb === null || !Number.isFinite(gb) || gb <= 0) return 'baseline';
  return gb < 3 ? 'still' : gb >= 4 ? 'rich' : 'baseline';
}

/**
 * The device's memory in whole GB, or null. The apps ask the native side (bytes; a "4 GB" phone reports about 3.7, so it is
 * rounded); a browser may give navigator.deviceMemory (Chrome only, already rounded and capped at 8).
 */
export async function deviceGb(): Promise<number | null> {
  const native = plugin<{ deviceMemory?: () => Promise<{ bytes?: number }> }>('GameServices');
  if (native?.deviceMemory) {
    const got = await call<{ bytes?: number }>(() => native.deviceMemory?.());
    if (got && typeof got.bytes === 'number' && got.bytes > 0) return Math.round(got.bytes / GB);
  }
  const web = navigatorLike()?.deviceMemory;
  return typeof web === 'number' && web > 0 ? web : null;
}

let known: Promise<HeroTier> | null = null;

/** The tier, asked once per launch (Reduce motion is read fresh by the caller, since the player can change it). */
export function heroTier(): Promise<HeroTier> {
  known ??= deviceGb().then((gb) => tierFor(gb, false), () => 'baseline' as const);
  return known.then((t) => (motionReduced() ? 'still' : t));
}
