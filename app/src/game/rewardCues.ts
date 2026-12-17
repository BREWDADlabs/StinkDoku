// Sounds and buzzes for the moments off the board: sheets, the flames of a win, a race or match starting, a badge and
// running out of puff. The Game sounds and Haptics settings are honored inside play() and haptic().
import { useEffect } from 'preact/hooks';
import { haptic } from '../brand/haptics';
import { setSheetCue } from '../brand/ui/sheetCue';
import { gameAudio } from './services';

/** The pause between one flame and the next. */
const FLAME_GAP_MS = 220;

/** One rising sound and a light buzz per flame; with reduced motion, only the last. Returns a stop for the ones not yet played. */
export function cueFlames(count: number, reduced: boolean): () => void {
  const flame = (i: number): void => {
    gameAudio().play('flame', i);
    void haptic('light');
  };
  const first = reduced ? count - 1 : 0;
  const timers: ReturnType<typeof setTimeout>[] = [];
  for (let i = Math.max(0, first); i < count; i++) timers.push(setTimeout(() => flame(i), (i - first) * FLAME_GAP_MS));
  return () => timers.forEach(clearTimeout);
}

export function cueGo(): void {
  gameAudio().play('go');
  void haptic('medium');
}
export const cueTick = (): void => void gameAudio().play('tick');
export const cueBadge = (): void => void haptic('success');
export const cueOutOfPuff = (): void => void haptic('warning');

/** Gives every sheet its soft open and close, for as long as the app is up. */
export function useCueSheets(): void {
  useEffect(() => {
    setSheetCue((what) => void gameAudio().play(what));
    return () => setSheetCue(null);
  }, []);
}
