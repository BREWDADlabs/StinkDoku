import { noWinYet } from './firstrun';

/** The room sizes the Friends menu offers. */
export const H2H_SIZE_CHOICES = [6, 7, 8, 9] as const;

/**
 * The room size the Friends menu opens on: the size picked last on this device, else 9x9 (what it always was) for any
 * existing save, else 6x6 for a truly new save. Nothing is stored until the player picks one, and a linked device with
 * restored progress counts as an existing save.
 */
export function h2hDefaultSize(save: { unlocked: number; levels: Record<string, { done?: boolean } | undefined> }, picked: unknown): number {
  if (typeof picked === 'number' && (H2H_SIZE_CHOICES as readonly number[]).includes(picked)) return picked;
  return noWinYet(save) && save.unlocked <= 1 ? 6 : 9;
}
