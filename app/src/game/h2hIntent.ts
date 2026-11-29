// What the head-to-head screens should do when they open: set by the friends screen, read once.
import { signal } from '@preact/signals';

export type H2hIntent = { kind: 'host'; roomCode: string; challenged: string } | { kind: 'join'; roomCode: string };

export const h2hIntent = signal<H2hIntent | null>(null);

/** Takes the pending intent, leaving none behind. */
export function takeH2hIntent(): H2hIntent | null {
  const intent = h2hIntent.peek();
  h2hIntent.value = null;
  return intent;
}
