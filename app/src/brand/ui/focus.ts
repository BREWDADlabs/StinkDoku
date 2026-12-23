// Focus helpers for dialogs: find focusable controls, trap Tab inside, and make the page behind inert.
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hasAttribute('inert'));
}

/** Keeps Tab and Shift+Tab inside `root`. Returns true when it moved focus. */
export function trapTab(root: HTMLElement, event: KeyboardEvent): boolean {
  if (event.key !== 'Tab') return false;
  const items = focusables(root);
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) {
    event.preventDefault();
    root.focus();
    return true;
  }
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === root)) {
    event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

/**
 * Marks everything outside `host` inert (siblings of host and of each ancestor up to <body>), so the
 * page behind a dialog cannot be reached by tab, click or a screen reader. Returns a function that undoes it.
 */
export function inertOutside(host: HTMLElement): () => void {
  const marked: Element[] = [];
  let node: HTMLElement | null = host;
  while (node && node !== document.body) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    for (const sibling of [...parent.children]) {
      // The toast area is a live region the player needs while a sheet is open ("Copied", "Saved"): it stays reachable.
      if (sibling !== node && !sibling.hasAttribute('inert') && !sibling.classList.contains('toast-host')) {
        sibling.setAttribute('inert', '');
        marked.push(sibling);
      }
    }
    node = parent;
  }
  return () => marked.forEach((el) => el.removeAttribute('inert'));
}
