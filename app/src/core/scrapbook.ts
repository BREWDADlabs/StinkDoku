// Scrapbook and family pages: the pure parts. A picture is "found" once a level reveal has shown it
// (extras.scenes[id]); the family page counts correct dragons per dragon from extras.dragonCounts.
export interface SceneRef {
  id: string;
  name: string;
  alt: string;
}

export interface FoundScene {
  first: string;
  level: number | null;
}

export interface ScrapbookSlot<T extends SceneRef = SceneRef> {
  scene: T;
  found: FoundScene | null;
}

/** One slot per picture in the library, in library order; found ones carry when and where they were first seen. */
export function scrapbookSlots<T extends SceneRef>(library: readonly T[], found: Record<string, FoundScene | undefined>): ScrapbookSlot<T>[] {
  return library.map((scene) => ({ scene, found: found[scene.id] ?? null }));
}

export const foundCount = (slots: readonly ScrapbookSlot[]): number => slots.filter((s) => s.found).length;

const whole = (value: unknown): number => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Counts saved under an index that is no longer a dragon, and the palette slot they are shown with. A save from
 * when there were ten dragons holds the pocket dragon under index 9; it stands on the mint area, index 7. The save is never
 * rewritten for this: `dragonCounts` stays an array by palette index ("times you placed a dragon on that color"), and
 * an old count under index 9 is added to index 7 when it is read.
 */
export const MERGED_COUNTS: Readonly<Record<number, readonly number[]>> = { 7: [9] };

/** How many times the dragon of palette slot `slot` (0-8) has been placed; a missing or odd entry counts as 0. */
export function placedCount(counts: readonly number[], slot: number): number {
  return (MERGED_COUNTS[slot] ?? []).reduce((sum, old) => sum + whole(counts[old]), whole(counts[slot]));
}
