// The back stack: the topmost open thing (a sheet, a confirm) closes first when the user presses
// Android back (game/nav.ts asks handleBack before it leaves a screen). Each opener pushes a handler and removes it on close.
type BackHandler = () => void;

const stack: BackHandler[] = [];

/** Registers a back handler; returns a function that removes it. */
export function pushBack(handler: BackHandler): () => void {
  stack.push(handler);
  return () => {
    const i = stack.lastIndexOf(handler);
    if (i >= 0) stack.splice(i, 1);
  };
}

/** Runs the topmost handler. Returns true when something handled the back press. */
export function handleBack(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top();
  return true;
}

/** How many handlers are open (for tests). */
export function backDepth(): number {
  return stack.length;
}
