// Reset marks of players that were linked together.
//
// Each player's saved campaign carries a reset mark `r` (see src/shared/progress.js). When two players that each reset once are
// linked, both histories are real and both are kept, but the merged copy can hold only one mark. A device still on the other
// mark would then look stale on its next sync and lose what it sends. The merged copy therefore remembers the marks it
// absorbed (`_linked`, in the stored JSON only, never sent to clients), and a sync that carries one of them counts as current.
// A real reset writes a new copy without `_linked`, so marks from before it are stale again.
const MAX_LINKED_MARKS = 8;

function marksOf(blob) {
  if (!blob || typeof blob !== 'object') return [];
  const out = Array.isArray(blob._linked) ? blob._linked.filter(Number.isInteger) : [];
  if (Number.isInteger(blob.r)) out.push(blob.r);
  return out;
}

// The marks to remember after merging the two stored blobs (either may be null).
export function linkedMarks(a, b) {
  return [...new Set([...marksOf(a), ...marksOf(b)])].sort((x, y) => y - x).slice(0, MAX_LINKED_MARKS);
}

// Gives an incoming blob the stored mark when it carries one the stored copy absorbed in a link.
export function alignLinkedMark(incoming, stored) {
  if (!stored || incoming.r == null || stored.r == null || incoming.r === stored.r) return;
  if (Array.isArray(stored._linked) && stored._linked.includes(incoming.r)) incoming.r = stored.r;
}
